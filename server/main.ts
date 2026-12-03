import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Agent } from "./agent.js";
import { USAGE, UsageError, missingBuild, parseArgs, readBrief } from "./args.js";
import { newSecret } from "./auth.js";
import { sessionCwd } from "./cwd.js";
import { AuthError, buildSdkEnv, loadToken } from "./env.js";
import { AppServer } from "./http.js";
import type { UIMessage } from "@tanstack/ai";
import { historyMessages, listHistory, rewindPoint, storedMessages } from "./history.js";
import { Hub, type SwitchTarget } from "./hub.js";
import { IdleWatch, installStopHandlers } from "./lifecycle.js";
import { lockFork } from "./lock.js";
import { openBrowser } from "./open.js";
import { findScreens } from "./screen-log.js";
import { SessionFiles } from "./session-files.js";
import { showScreenServer } from "./show-screen.js";
import { CompareBrowser, resolveChrome } from "./browser.js";
import { compareScreen } from "./compare.js";
import { headSha } from "./git.js";

/** Project root: the nearest folder above this file with a package.json (works from src and dist). */
export function projectRoot(from = dirname(fileURLToPath(import.meta.url))): string {
  let dir = from;
  while (!existsSync(join(dir, "package.json"))) {
    const up = dirname(dir);
    if (up === dir) throw new Error("package.json not found above " + from);
    dir = up;
  }
  return dir;
}

/**
 * `<artifact-dir>` per the artifact protocol: `${AGENT_ARTIFACTS_DIR:-~/.cache/agent-artifacts}/<repo>/`.
 * `<repo>` is the parent folder of the git common dir, so a linked worktree shares its main repo's folder.
 */
export function artifactRoot(cwd: string, env = process.env): string {
  if (env.VC_ARTIFACT_DIR) return env.VC_ARTIFACT_DIR;
  let repo = basename(cwd);
  try {
    const common = execFileSync("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    repo = basename(dirname(common));
  } catch {
    /* not a git repo: use the folder name */
  }
  return join(env.AGENT_ARTIFACTS_DIR || join(homedir(), ".cache", "agent-artifacts"), repo);
}

export function claudePath(env = process.env): string {
  if (env.VC_CLAUDE) return env.VC_CLAUDE;
  const local = join(homedir(), ".local", "bin", "claude");
  return existsSync(local) ? local : "claude";
}

async function main(): Promise<number> {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(`vc: ${e.message}\n\n${USAGE}\n`);
      return 2;
    }
    throw e;
  }
  if (args.help) {
    process.stdout.write(USAGE + "\n");
    return 0;
  }

  const root = projectRoot();
  const missing = missingBuild(root);
  if (missing) {
    process.stderr.write(missing + "\n");
    return 1;
  }

  let token: string;
  let brief: string | null = null;
  let cwd: string;
  try {
    token = loadToken();
    if (args.brief) brief = readBrief(args.brief);
    cwd = args.fork ? sessionCwd(args.fork) : process.cwd();
  } catch (e) {
    if (e instanceof AuthError || e instanceof UsageError || e instanceof Error) {
      process.stderr.write(`vc: ${e.message}\n`);
      return 1;
    }
    throw e;
  }

  const artifacts = artifactRoot(cwd);
  let releaseLock = () => {};
  if (args.fork) {
    try {
      releaseLock = lockFork(artifacts, args.fork);
    } catch (e) {
      process.stderr.write(`vc: ${(e as Error).message}\n`);
      return 1;
    }
  }

  const files = new SessionFiles(artifacts, randomUUID());
  const appendPrompt = readFileSync(join(root, "prompt.md"), "utf8").replaceAll("{{CONTENT_DIR}}", files.content);
  let server: AppServer | null = null;
  let agent: Agent | null = null;
  let stopping = false;

  const hub = new Hub({
    files,
    context: { cwd, forkOf: args.fork, sessionId: null },
    screenUrl: (id) => server!.screenUrl(id),
    onClientsChanged: (n) => idle.setClients(n),
    onBusyChanged: (b) => idle.setBusy(b),
    onHandover: (h) => {
      process.stdout.write(`\nHanded over. Continue in your terminal:\n  ${h.command}\n`);
      setTimeout(() => shutdown("handed over"), 1500);
    },
  });

  const shutdown = (reason: string) => {
    if (stopping) return;
    stopping = true;
    process.stderr.write(`vc: stopping (${reason})\n`);
    agent?.close();
    void browser.close();
    hub.stop();
    idle.stop();
    releaseLock();
    const done = () => process.exit(process.exitCode ?? 0);
    setTimeout(done, 3000).unref();
    void server?.close().then(done, done);
  };
  const idle = new IdleWatch(() => shutdown("idle for 4 hours"));
  /** Headless Chromium for compare_screen, started on its first use. */
  const browser = new CompareBrowser(
    () => resolveChrome(process.env),
    () => ({ reservedOrigins: server!.ports.map((p) => `http://127.0.0.1:${p}`), mockupPrefix: server!.capPrefix }),
  );
  /** Origins the user allowed compare_screen to screenshot in this run. */
  const approvedOrigins = new Set<string>();
  const compare = (input: unknown) =>
    compareScreen(
      {
        broker: hub.screens,
        contracts: hub.contracts,
        files,
        shoot: browser.shoot,
        mockupUrl: (id) => server!.screenUrl(id),
        reservedPorts: () => server!.ports,
        approvedOrigins,
        askOrigin: (origin) => hub.cards.confirm("Compare: screenshot a local page", origin),
        head: () => headSha(hub.context.cwd),
      },
      input,
    );
  installStopHandlers(process, shutdown);

  server = new AppServer({ hub, key: newSecret(), screenCap: newSecret(), webDist: join(root, "web", "dist"), contentDir: files.content });
  await server.listen(args.port);
  process.stdout.write(`Visual Companion: ${server.url}\n`);
  if (args.fork) {
    process.stdout.write(`This app now continues session ${args.fork} as a fork. Stop using the original terminal session.\n`);
  }
  if (args.open && !openBrowser(server.url)) process.stdout.write("Open the URL above in your browser.\n");

  /** Screens an earlier vc run showed in the session being forked: back in the pane, the waiting one waiting again. */
  const restoreScreens = (sessionId: string, sessionCwdNow: string) => {
    try {
      hub.restoreScreens(findScreens([artifactRoot(sessionCwdNow), files.root], sessionId));
    } catch (e) {
      process.stderr.write(`vc: could not bring back screens: ${(e as Error).message}\n`);
    }
  };
  if (args.fork) restoreScreens(args.fork, cwd);

  /** The trust answer per folder, so a new session in a folder asks only once. */
  const trustByCwd = new Map<string, boolean>();
  const trusted = args.fork ? true : await hub.cards.askTrust(cwd);
  if (stopping) return 0;
  if (!args.fork) {
    trustByCwd.set(cwd, trusted);
    hub.notice(trusted ? "Loaded this folder's project settings." : "Running with your user settings only.");
  }

  const env = buildSdkEnv(process.env, token);
  /** Bumped on every switch: events from an agent of an older generation are ignored. */
  let generation = 0;

  const launch = async (target: { cwd: string; forkOf: string | null; resumeAt?: string | null; trusted: boolean; brief: string | null }) => {
    const gen = ++generation;
    const live = () => gen === generation && !stopping;
    const a = new Agent(
      {
        claudePath: claudePath(),
        env,
        cwd: target.cwd,
        forkOf: target.forkOf,
        resumeAt: target.resumeAt ?? null,
        trusted: target.trusted,
        appendPrompt,
        permissionMode: args.permissionMode,
        // One MCP server instance per query: an instance stays bound to the transport it first connected to.
        mcp: showScreenServer(hub.screens, { contracts: hub.contracts, files, compare }),
        canUseTool: hub.cards.canUseTool,
        threadId: hub.threadId,
        onStop: (input) => (live() ? hub.onStop(input) : {}),
        onEdit: () => live() && hub.contracts.markBuilt(),
      },
      {
        onReady: () => {
          if (!live()) return;
          hub.setAuth("subscription");
          hub.attachAgent(a);
          if (target.brief) hub.submit(target.brief);
        },
        onChunk: (chunk) => live() && hub.onAgentChunk(chunk),
        onSessionId: (sessionId) => live() && hub.setContext({ sessionId }),
        onAuthFailed: (e) => {
          if (!live()) return;
          hub.setAuth("failed");
          hub.notice(e.message);
          process.stderr.write(`vc: ${e.message}\n`);
        },
        onBusy: (b) => live() && hub.setBusy(b),
        onUsage: (u) => live() && hub.updateUsage(u),
        onCommands: (c) => live() && hub.setCommands(c),
        onExit: (e) => {
          if (!live()) return;
          hub.notice(e ? `Claude Code stopped: ${e.message}` : "Claude Code stopped.");
          hub.stop();
        },
      },
    );
    agent = a;
    await a.start();
  };

  let switching = false;
  /** Stops the current agent and starts the chosen session: a fork of a past one, or a new one here. */
  const switchTo = async (target: SwitchTarget) => {
    if (stopping) throw new Error("The app is stopping.");
    if (switching) throw new Error("Already switching sessions.");
    switching = true;
    try {
      /** `release: null` keeps the current lock (a rewind stays on the same conversation). */
      let next: {
        cwd: string;
        forkOf: string | null;
        resumeAt?: string | null;
        trusted: boolean | null;
        history: UIMessage[];
        release: (() => void) | null;
        title: string;
        notice?: string;
      };
      if (target.kind === "rewind") {
        const here = hub.context.cwd;
        const at = rewindPoint(await storedMessages(target.sessionId), target);
        const quoted = target.text.length > 60 ? target.text.slice(0, 60) + "…" : target.text;
        next = {
          cwd: here,
          // Nothing before the first message: a fresh session in the same folder.
          forkOf: at ? target.sessionId : null,
          resumeAt: at,
          trusted: at ? true : (trustByCwd.get(here) ?? true),
          history: target.before,
          release: null,
          title: target.sessionId.slice(0, 8),
          notice: `Rewound to before “${quoted}”. The conversation after it stays in session ${target.sessionId.slice(0, 8)} (History).`,
        };
      } else if (target.kind === "fork") {
        if (target.sessionId === hub.context.sessionId) throw new Error("That is the session you are in.");
        const forkCwd = sessionCwd(target.sessionId);
        if (!existsSync(forkCwd)) throw new Error(`That session's folder no longer exists: ${forkCwd}`);
        const release = lockFork(artifactRoot(forkCwd), target.sessionId);
        let history: UIMessage[] = [];
        try {
          history = await historyMessages(target.sessionId);
        } catch {
          // The fork still carries the whole conversation; only the visible history is missing.
        }
        // As with `vc --fork`: Claude Code already ran in that folder, so its settings are trusted.
        next = { cwd: forkCwd, forkOf: target.sessionId, trusted: true, history, release, title: target.sessionId.slice(0, 8) };
      } else {
        const here = hub.context.cwd;
        next = { cwd: here, forkOf: null, trusted: trustByCwd.get(here) ?? null, history: [], release: () => {}, title: "" };
      }
      generation++;
      const old = agent;
      agent = null;
      if (old) {
        await old.interrupt().catch(() => undefined);
        old.close();
      }
      if (next.release) {
        releaseLock();
        releaseLock = next.release;
      }
      hub.reset({ cwd: next.cwd, forkOf: next.forkOf, sessionId: null }, next.history);
      if (target.kind === "fork") restoreScreens(target.sessionId, next.cwd);
      let trust = next.trusted;
      if (trust === null) {
        trust = await hub.cards.askTrust(next.cwd);
        trustByCwd.set(next.cwd, trust);
      }
      if (stopping) return;
      hub.notice(
        next.notice ??
        (next.forkOf
          ? `Continuing session ${next.title} as a copy. Its original transcript is left as it was.`
          : trust
            ? "New session. Loaded this folder's project settings."
            : "New session. Running with your user settings only."),
      );
      void launch({ cwd: next.cwd, forkOf: next.forkOf, resumeAt: next.resumeAt, trusted: trust, brief: null }).catch((e) => {
        hub.notice(`Claude Code did not start: ${(e as Error).message}`);
      });
    } finally {
      switching = false;
    }
  };
  hub.configure({
    history: {
      list: () => listHistory(),
      preview: async (id) => ({ cwd: sessionCwd(id), messages: await historyMessages(id) }),
    },
    onSwitch: switchTo,
  });

  await launch({ cwd, forkOf: args.fork, trusted, brief });
  return 0;
}

/** Entry for `bin/vc`. */
export function run(): void {
  main().then(
    (code) => {
      if (code !== 0) process.exit(code);
    },
    (e) => {
      process.stderr.write(`vc: ${(e as Error).stack ?? e}\n`);
      process.exit(1);
    },
  );
}

export { main };
