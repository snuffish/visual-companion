import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Agent, editTarget, hasPluginCommands } from "../agent/agent.js";
import { USAGE, UsageError, missingBuild, originAppUrlOf, parseArgs, readBrief, returnTargetOf } from "./args.js";
import { startDevWatch } from "./dev.js";
import { formatChecks, runChecks } from "./doctor.js";
import { allDecisions, listRecords, latestDecisions, revokeRecord, runWhy } from "./decisions.js";
import { repoRoot } from "../decisions/decision-record.js";
import { repoPath, why } from "../decisions/why.js";
import { annotations, formatReport } from "../decisions/check.js";
import { runCheck } from "./check.js";
import { formatLive } from "../decisions/check-live.js";
import { DecisionHints, recordsIndex } from "../decisions/context.js";
import { writeRunFile, type RunFile } from "./running.js";
import { runShow } from "./show.js";
import { cliShow } from "../screens/cli-show.js";
import { PERMISSION_MODES, type Asker, type EffortLevel, type SessionSettings, type VcPermissionMode } from "../../shared/protocol.js";
import { newSecret } from "../http/auth.js";
import { sessionCwd } from "../session/cwd.js";
import { AuthError, buildSdkEnv, loadToken } from "./env.js";
import { AppServer } from "../http/http.js";
import type { UIMessage } from "@tanstack/ai";
import { historyMessages, listHistory, rewindPoint, searchHistory, storedMessages } from "../session/history.js";
import { Hub, type SwitchTarget } from "../session/hub.js";
import { IdleWatch, installStopHandlers } from "./lifecycle.js";
import { lockFork } from "./lock.js";
import { openAppLink, openBrowser } from "./open.js";
import { findScreens, screenCounts } from "../screens/screen-log.js";
import { SessionFiles } from "../session/session-files.js";
import { MAIN_ASKER, showScreenServer } from "../screens/show-screen.js";
import { AskerIndex } from "../agent/askers.js";
import { CompareBrowser, resolveChrome } from "../screens/browser.js";
import { compareScreen } from "../screens/compare.js";
import { codeSince } from "../screens/compare-code.js";
import { diffScreens } from "../screens/screen-diff.js";
import { cropDrawings, type DrawingShape } from "../screens/drawings.js";
import { findContracts, findDecisionLines, lineage } from "../session/session-history.js";
import { writeDecisions } from "../decisions/decisions.js";
import { gitCommonDir, headSha } from "../util/git.js";
import { runMcp, vcInbox } from "./mcp.js";
import { continueTarget, markHandedOver, readLastSession, resumeLine, writeLastSession, type ContinueTarget } from "../session/last-session.js";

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
  const common = gitCommonDir(cwd);
  // Not a git repo: use the folder name.
  const repo = common ? basename(dirname(common)) : basename(cwd);
  return join(env.AGENT_ARTIFACTS_DIR || join(homedir(), ".cache", "agent-artifacts"), repo);
}

/** Every repo's `<artifact-dir>`, for counting screens across projects in the History panel. */
export function artifactRoots(env = process.env): string[] {
  if (env.VC_ARTIFACT_DIR) return [env.VC_ARTIFACT_DIR];
  const base = env.AGENT_ARTIFACTS_DIR || join(homedir(), ".cache", "agent-artifacts");
  try {
    return readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => join(base, d.name));
  } catch {
    return [];
  }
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
  if (args.doctor) {
    const cwd = process.cwd();
    const { text, code } = formatChecks(
      await runChecks({ root, cwd, env: process.env, nodeVersion: process.version, platform: process.platform, claudePath: claudePath(), artifactRoot: artifactRoot(cwd) }),
    );
    process.stdout.write(text);
    return code;
  }
  // `vc show` and `vc decisions` set exitCode instead of returning it: run() exits at once on a
  // non-zero code, which could cut off stdout to a pipe.
  if (args.show) {
    const cwd = process.cwd();
    const ac = new AbortController();
    const interrupt = () => ac.abort();
    process.once("SIGINT", interrupt);
    process.once("SIGTERM", interrupt);
    const r = await runShow(args.show, { root: artifactRoot(cwd), repo: gitCommonDir(cwd), signal: ac.signal, log: (line) => process.stderr.write(line + "\n") });
    process.stdout.write(r.stdout);
    process.exitCode = r.code;
    return 0;
  }
  if (args.mcp) {
    const dir = resolve(args.mcp.dir ?? process.cwd());
    const runtimeDist = join(root, "dist", "runtime");
    if (!existsSync(join(runtimeDist, "mcp-app.js"))) {
      process.stderr.write(`vc mcp: the card runtime is not built.\nBuild it once:\n  npm --prefix ${root} ci\n  npm --prefix ${root} run build\n`);
      return 1;
    }
    // Returns once connected; the stdio transport keeps the process alive until the host closes it.
    await runMcp({
      root: artifactRoot(dir),
      runtimeDist,
      head: () => headSha(dir),
      inbox: args.mcp.inbox ? vcInbox(artifactRoot(dir), gitCommonDir(dir)) : null,
      // vc's skills as the host's prompts, read from src/ like prompt.md.
      pluginDir: join(root, "src", "plugin"),
      why: async ({ path, line }) => {
        const top = await repoRoot(dir);
        const rel = repoPath(top, dir, path);
        if (!rel) throw new Error(`${path} is not inside the repository at ${top}.`);
        return why(top, rel, line ?? null);
      },
    });
    return 0;
  }
  if (args.decisions) {
    const at = artifactRoot(process.cwd());
    try {
      const rv = args.decisions.revoke;
      if (rv) process.stdout.write(revokeRecord(await repoRoot(process.cwd()), rv.id, rv.reason));
      else if (args.decisions.records) process.stdout.write(listRecords(await repoRoot(process.cwd())));
      else process.stdout.write(args.decisions.all ? allDecisions(at) : latestDecisions(at));
    } catch (e) {
      process.stderr.write(`vc: ${(e as Error).message}\n`);
      process.exitCode = 1;
    }
    return 0;
  }
  if (args.check) {
    const r = await runCheck(args.check, { cwd: process.cwd(), root });
    process.stdout.write(args.check.json ? JSON.stringify(r, null, 2) + "\n" : formatReport(r) + (r.live ? formatLive(r.live) : ""));
    if (process.env.GITHUB_ACTIONS === "true" && !args.check.json) process.stdout.write(annotations(r.findings));
    process.exitCode = r.code;
    return 0;
  }
  if (args.why) {
    try {
      const r = await runWhy(process.cwd(), args.why.target);
      process.stdout.write(args.why.json ? JSON.stringify(r, null, 2) + "\n" : r.text);
    } catch (e) {
      process.stderr.write(`vc: ${(e as Error).message}\n`);
      process.exitCode = 1;
    }
    return 0;
  }
  const missing = missingBuild(root);
  if (missing) {
    process.stderr.write(missing + "\n");
    return 1;
  }

  let token: string;
  let brief: string | null = null;
  let cwd: string;
  /** `--continue`: the last vc session of this folder, in place or (after Back to CLI) as a copy. */
  let cont: ContinueTarget | null = null;
  try {
    token = loadToken();
    if (args.brief) brief = readBrief(args.brief);
    cwd = args.fork ? sessionCwd(args.fork) : process.cwd();
    if (args.continue) cont = continueTarget(readLastSession(artifactRoot(cwd)), cwd, args.force);
  } catch (e) {
    if (e instanceof AuthError || e instanceof UsageError || e instanceof Error) {
      process.stderr.write(`vc: ${e.message}\n`);
      return 1;
    }
    throw e;
  }

  /** The session this run starts from: a fork (--fork, or --continue after a hand-over) or an in-place resume. */
  const startFork = args.fork ?? (cont?.fork ? cont.sessionId : null);
  const startResume = cont && !cont.fork ? cont.sessionId : null;

  const artifacts = artifactRoot(cwd);
  let releaseLock = () => {};
  /** The session id whose lock this run holds; a second vc on it is refused. */
  let lockedId: string | null = null;
  const lockId = startFork ?? startResume;
  if (lockId) {
    try {
      releaseLock = lockFork(artifacts, lockId);
      lockedId = lockId;
    } catch (e) {
      process.stderr.write(`vc: ${(e as Error).message}\n`);
      return 1;
    }
  }

  const files = new SessionFiles(artifacts, randomUUID());
  const appendPrompt = readFileSync(join(root, "src", "server", "agent", "prompt.md"), "utf8").replaceAll("{{CONTENT_DIR}}", files.content);
  /** vc's own plugin: its skills show as /vc:<name> in vc sessions only. Read from src/, like prompt.md. */
  const pluginDir = join(root, "src", "plugin");
  /** The missing-plugin warning prints once per run, not once per session switch. */
  let pluginWarned = false;
  let server: AppServer | null = null;
  let agent: Agent | null = null;
  let stopping = false;
  /** This run's entry for `vc show`; it follows the session to another repo. */
  let runFile: RunFile | null = null;

  /** Which subagent made each vc tool call (D4's inbox tags). */
  const askers = new AskerIndex();
  /** Where ⟲ Back hands over; it stays the same across session switches in this run. */
  const returnTo = returnTargetOf(args.returnTo);
  /** Which session Back hands over when vc runs a copy: the original by default. */
  const backTo = args.backTo ?? "original";
  /** The session this run's copy came from; a fork from History changes it, a rewind or new session keeps it. */
  let origin: string | null = startFork;
  const originUrl = originAppUrlOf(args.fork);
  const hub = new Hub({
    files,
    context: { cwd, forkOf: startFork, sessionId: startResume, returnTo, origin, ...(startResume ? { resumed: true } : {}) },
    backTo,
    originApp: args.fork && originUrl ? { sessionId: args.fork, url: originUrl } : null,
    settings: { mode: args.permissionMode },
    screenUrl: (id) => server!.screenUrl(id),
    onClientsChanged: (n) => idle.setClients(n),
    onBusyChanged: (b) => idle.setBusy(b),
    openApp: (url) => openAppLink(url),
    onHandover: (h) => {
      if (h.returnTo === "desktop" && h.appUrl) {
        const what = h.toOriginal ? "the original session" : "it";
        const how = h.openedApp ? `Opened ${what} in the Claude app` : `Open ${what} in the Claude app`;
        process.stdout.write(`\nHanded over. ${how}:\n  ${h.appUrl}\nor continue in a terminal:\n  ${h.command}\n`);
      } else if (h.toOriginal) {
        process.stdout.write(`\nHanded over. Go back to the session you started vc from (${h.sessionId.slice(0, 8)}); closed it? Run:\n  ${h.command}\n`);
      } else {
        process.stdout.write(`\nHanded over. Continue in your terminal:\n  ${h.command}\n`);
      }
      // Started as a background job, this line reaches the original session when vc exits.
      if (h.handback) process.stdout.write(`${h.handback.message}\n`);
      try {
        if (h.sessionId) markHandedOver(artifactRoot(h.cwd), h.sessionId);
      } catch {
        // the resume line still works; vc --continue would resume in place instead of forking
      }
      setTimeout(() => shutdown("handed over"), 1500);
    },
  });

  /** Printed once per session when Claude Code or vc stops, so the session can be picked up again. */
  const printed = new Set<string>();
  const printResume = (sessionId: string | null, sessionCwdNow: string) => {
    if (!sessionId || printed.has(sessionId)) return;
    printed.add(sessionId);
    process.stdout.write(resumeLine(sessionId, sessionCwdNow));
  };

  const shutdown = (reason: string) => {
    if (stopping) return;
    stopping = true;
    process.stderr.write(`vc: stopping (${reason})\n`);
    // After Back to CLI the hand-over message already printed the command.
    if (reason !== "handed over") printResume(agent?.sessionId ?? hub.context.sessionId, hub.context.cwd);
    agent?.close();
    void browser.close();
    hub.stop(true);
    idle.stop();
    releaseLock();
    runFile?.release();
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
  const compare = (input: unknown, asker?: Asker) =>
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
        code: async (base) => codeSince(await repoRoot(hub.context.cwd), base),
      },
      input,
      asker,
    );
  /** Crops the boxes a user drew on a screen, for show_screen and `vc show`. */
  const drawings = (file: string, shapes: DrawingShape[]) => {
    const url = (f: string) => {
      const id = hub.screens.idOf(f);
      return id && hub.screens.html(id) !== null ? server!.screenUrl(id) : null;
    };
    return cropDrawings({ shoot: browser.shoot, screenUrl: url, dir: files.dir }, file, shapes);
  };
  installStopHandlers(process, shutdown);

  /** `vc show`'s key: only in this run's file under `.visual-companion/running/`, mode 0600. */
  const cliToken = newSecret();
  server = new AppServer({
    hub,
    screenCap: newSecret(),
    webDist: join(root, "dist", "web"),
    runtimeDist: join(root, "dist", "runtime"),
    dev: args.dev,
    cliShow: {
      token: cliToken,
      pid: process.pid,
      handle: (body, signal) =>
        cliShow({ broker: hub.screens, files, notice: (t) => hub.notice(t), stopped: () => hub.isStopped || stopping, drawings, setWaiting: (w) => idle.setWaiting(w) }, body, signal),
    },
  });
  await server.listen(args.port);
  process.stdout.write(`Visual Companion: ${server.url}\n`);
  hub.live.configure({
    proxy: server.live,
    reservedPorts: () => server!.ports,
    askOrigin: (origin) => hub.cards.confirm("Live: show a local app in the pane", origin),
    askRoute: (origin) => hub.cards.confirm("Live: let the app in the pane call another local server", origin),
    // Drawn areas on the live app, cut from a shot of the page through compare_screen's browser.
    crop: (url, shapes) => cropDrawings({ shoot: browser.shoot, screenUrl: () => url, dir: files.dir, kind: "page" }, "live.html", shapes),
  });
  try {
    runFile = writeRunFile(artifacts, { pid: process.pid, port: server.ports[0]!, token: cliToken, cwd, repo: gitCommonDir(cwd), at: Date.now() });
  } catch (e) {
    process.stderr.write(`vc: vc show will not find this app: ${(e as Error).message}\n`);
  }
  if (args.dev) {
    const app = server;
    startDevWatch(root, () => app.reloadClients());
    process.stdout.write("Dev mode: src/web and src/runtime rebuild on save and the page reloads; restart vc for src/server changes.\n");
  }
  if (args.fork) {
    process.stdout.write(
      backTo === "original"
        ? `This app continues session ${args.fork} as a copy; the original is left as it was. ⟲ Back returns to it with a note of what was decided.\n`
        : `This app now continues session ${args.fork} as a fork. Stop using the original terminal session.\n`,
    );
  }
  if (cont) process.stdout.write(cont.note ? `${cont.note}\n` : `Resuming session ${cont.sessionId} in place.\n`);
  if (args.open && !openBrowser(server.url)) process.stdout.write("Open the URL above in your browser.\n");

  /** Screens an earlier vc run showed in the session being forked: back in the pane, the waiting one waiting again. */
  /**
   * Picks up a session vc ran before (fork, Resume, --continue): its screens, the latest build contract
   * per mockup, and its decisions, through every session it continues in turn.
   */
  const restoreSession = (sessionId: string, sessionCwdNow: string) => {
    const roots = [artifactRoot(sessionCwdNow), files.root];
    hub.continueFrom(sessionId);
    try {
      hub.restoreScreens(findScreens(roots, sessionId));
    } catch (e) {
      process.stderr.write(`vc: could not bring back screens: ${(e as Error).message}\n`);
    }
    try {
      const chain = new Set(lineage(roots, sessionId));
      hub.setLineage(chain);
      hub.contracts.load(findContracts(roots, chain));
      files.inherited = findDecisionLines(roots, chain, files.dir);
      if (files.inherited.length) writeDecisions(files.dir, files.inherited);
    } catch (e) {
      process.stderr.write(`vc: could not bring back contracts and decisions: ${(e as Error).message}\n`);
    }
  };
  if (startFork ?? startResume) restoreSession((startFork ?? startResume)!, cwd);

  /** The trust answer per folder, so a new session in a folder asks only once. */
  const trustByCwd = new Map<string, boolean>();
  // A fork's folder was trusted by the CLI; an in-place resume keeps the answer it ran with.
  const trusted = startFork ? true : cont ? cont.trusted : await hub.cards.askTrust(cwd);
  if (stopping) return 0;
  if (startResume) {
    trustByCwd.set(cwd, trusted);
    hub.notice(`Resumed session ${startResume.slice(0, 8)} in place.`);
  } else if (!startFork) {
    trustByCwd.set(cwd, trusted);
    hub.notice(trusted ? "Loaded this folder's project settings." : "Running with your user settings only.");
  }

  const env = buildSdkEnv(process.env, token);
  /** Bumped on every switch: events from an agent of an older generation are ignored. */
  let generation = 0;

  /** The trust the running session started with: a resume in place keeps it. */
  let runningTrusted = trusted;

  const launch = async (target: {
    cwd: string;
    forkOf: string | null;
    resume?: { id: string; fork: boolean } | null;
    resumeAt?: string | null;
    trusted: boolean;
    brief: string | null;
  }) => {
    const gen = ++generation;
    const live = () => gen === generation && !stopping;
    // The switcher's values carry into every new session: a rewind, fork or resume keeps them.
    const settings = launchSettings(hub.sessionSettings(), args.permissionMode);
    // Project settings are loaded for a fork (its folder ran in the CLI) and when the user trusted the folder.
    const effectiveTrust = Boolean(target.forkOf || target.resume?.fork) || target.trusted;
    runningTrusted = effectiveTrust;
    // The repository's active decision records: an index in the prompt, a note on the first edit of a file one owns.
    const recordsRoot = await repoRoot(target.cwd);
    let index = "";
    try {
      index = recordsIndex(recordsRoot);
    } catch (e) {
      process.stderr.write(`vc: could not read the decision records: ${(e as Error).message}\n`);
    }
    const hints = new DecisionHints();
    const a = new Agent(
      {
        claudePath: claudePath(),
        env,
        cwd: target.cwd,
        forkOf: target.forkOf,
        resume: target.resume ?? null,
        resumeAt: target.resumeAt ?? null,
        trusted: target.trusted,
        appendPrompt: appendPrompt + index,
        permissionMode: settings.permissionMode,
        model: settings.model,
        effort: settings.effort,
        // One MCP server instance per query: an instance stays bound to the transport it first connected to.
        mcp: showScreenServer(hub.screens, {
          askerFor: async (toolUseId) => {
            const task = await askers.taskFor(toolUseId);
            return task ? { kind: "subagent", id: task, label: hub.subagentLabel(task) ?? "Subagent" } : MAIN_ASKER;
          },
          contracts: hub.contracts,
          files,
          compare,
          confirm: (tool, detail) => hub.cards.confirm(tool, detail),
          drawings,
          openLive: (url) => hub.live.open(url, "claude"),
          surfaces: hub.surfaces,
          head: () => headSha(hub.context.cwd),
          why: async ({ path, line }) => {
            const here = hub.context.cwd;
            const top = await repoRoot(here);
            const rel = repoPath(top, here, path);
            if (!rel) throw new Error(`${path} is not inside the repository at ${top}.`);
            return why(top, rel, line ?? null);
          },
        }),
        // canUseTool is the second source of who made a call (D0); the stream is the first.
        canUseTool: (tool, input, o) => {
          if (o.agentID) askers.record(o.toolUseID, o.agentID);
          return hub.cards.canUseTool(tool, input, o);
        },
        threadId: hub.threadId,
        onStop: (input) => (live() ? hub.onStop(input) : {}),
        onEdit: (input) => {
          if (!live()) return;
          const target = editTarget(input.toolName, input.toolInput);
          hub.contracts.markBuilt(target ? resolve(hub.context.cwd, target) : null);
        },
        beforeEdit: (input) => {
          if (!live()) return {};
          const gate = hub.onBeforeEdit(input);
          if (Object.keys(gate).length) return gate;
          return hints.forEdit(recordsRoot, target.cwd, editTarget(input.toolName, input.toolInput));
        },
        pluginDir,
      },
      {
        onReady: () => {
          if (!live()) return;
          hub.setAuth("subscription");
          hub.attachAgent(a);
          if (target.brief) hub.submit(target.brief);
        },
        onChunk: (chunk) => live() && hub.onAgentChunk(chunk),
        onSessionId: (sessionId) => {
          if (!live()) return;
          hub.setContext({ sessionId });
          try {
            writeLastSession(artifactRoot(target.cwd), { sessionId, cwd: target.cwd, trusted: effectiveTrust, handedOver: false, at: Date.now() });
          } catch (e) {
            process.stderr.write(`vc: could not save the session for vc --continue: ${(e as Error).message}\n`);
          }
        },
        onAuthFailed: (e) => {
          if (!live()) return;
          hub.setAuth("failed", e.message);
          hub.notice(e.message);
          process.stderr.write(`vc: ${e.message}\n`);
        },
        onBusy: (b) => live() && hub.setBusy(b),
        onUsage: (u) => live() && hub.updateUsage(u),
        onSubagent: (s) => live() && hub.updateSubagent(s),
        onSubagentCall: (call, task) => askers.record(call, task),
        onCommands: (c) => {
          if (!live()) return;
          hub.setCommands(c);
          if (!pluginWarned && !hasPluginCommands(c)) {
            pluginWarned = true;
            process.stderr.write(`vc: the bundled plugin did not load (no /vc: commands); /vc:redesign is missing. Plugin folder: ${pluginDir}\n`);
          }
        },
        onExit: (e) => {
          if (!live()) return;
          hub.notice(e ? `Claude Code stopped: ${e.message}` : "Claude Code stopped.");
          hub.stop();
          // Back closes Claude Code first; the hand-over message already names the command.
          if (hub.isHandingOver) return;
          printResume(a.sessionId ?? hub.context.sessionId, target.cwd);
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
        resume?: { id: string; fork: boolean };
        /** Session id the new lock is on; with release null the current lock stays. */
        lockOn?: string | null;
        resumeAt?: string | null;
        trusted: boolean | null;
        history: UIMessage[];
        release: (() => void) | null;
        title: string;
        notice?: string;
      };
      if (target.kind === "resume") {
        const here = hub.context.cwd;
        // The same session again, in place: hold its lock (this run may hold it already).
        const release = lockedId === target.sessionId ? null : lockFork(artifactRoot(here), target.sessionId);
        next = {
          cwd: here,
          forkOf: null,
          resume: { id: target.sessionId, fork: false },
          lockOn: target.sessionId,
          trusted: runningTrusted,
          history: target.before,
          release,
          title: target.sessionId.slice(0, 8),
          notice: `Resumed session ${target.sessionId.slice(0, 8)} in place.`,
        };
      } else if (target.kind === "rewind") {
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
        origin = target.sessionId;
        next = { cwd: forkCwd, forkOf: target.sessionId, lockOn: target.sessionId, trusted: true, history, release, title: target.sessionId.slice(0, 8) };
      } else {
        const here = hub.context.cwd;
        next = { cwd: here, forkOf: null, lockOn: null, trusted: trustByCwd.get(here) ?? null, history: [], release: () => {}, title: "" };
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
        lockedId = next.lockOn ?? null;
      }
      const resumeId = next.resume && !next.resume.fork ? next.resume.id : null;
      hub.reset({ cwd: next.cwd, forkOf: next.forkOf, sessionId: resumeId, returnTo, origin, ...(resumeId ? { resumed: true } : {}) }, next.history);
      // A fork from History may be another repo's session: vc show from there finds this app.
      runFile?.move(artifactRoot(next.cwd), next.cwd, gitCommonDir(next.cwd));
      // A fork or an in-place Resume continues that session: its screens come back, a waiting one waits again.
      if (target.kind === "fork" || target.kind === "resume") restoreSession(target.sessionId, next.cwd);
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
      void launch({ cwd: next.cwd, forkOf: next.forkOf, resume: next.resume ?? null, resumeAt: next.resumeAt, trusted: trust, brief: null }).catch((e) => {
        hub.notice(`Claude Code did not start: ${(e as Error).message}`);
      });
    } finally {
      switching = false;
    }
  };
  // The search covers the sessions the panel lists; a newer search stops the one before it.
  let listed: string[] = [];
  let searches = 0;
  hub.configure({
    history: {
      list: async () => {
        const sessions = await listHistory(undefined, screenCounts([...artifactRoots(), files.root]));
        listed = sessions.map((s) => s.sessionId);
        return sessions;
      },
      preview: async (id) => ({ cwd: sessionCwd(id), messages: await historyMessages(id) }),
      search: (query) => {
        const mine = ++searches;
        return searchHistory(query, listed, { stale: () => mine !== searches });
      },
    },
    onSwitch: switchTo,
    frameCss: () => server!.frameCss(),
    // The compare view's notes: drawn boxes cropped as show_screen crops them.
    cropScreen: drawings,
    // The compare view's Diff: two of this session's own screens, through compare_screen's browser.
    diffScreens: (before, after, width) =>
      diffScreens({ shoot: browser.shoot, mockupUrl: (id) => (hub.screens.html(id) === null ? null : server!.screenUrl(id)) }, before, after, width),
  });

  await launch({ cwd, forkOf: startFork, resume: startResume ? { id: startResume, fork: false } : null, trusted, brief });
  return 0;
}

/** The agent options for the switcher's values in effect; a mode vc does not offer falls back to the flag. */
export function launchSettings(s: SessionSettings, flagMode: VcPermissionMode | null): { permissionMode: VcPermissionMode | null; model: string | null; effort: EffortLevel | null } {
  const mode = (PERMISSION_MODES as readonly string[]).includes(s.mode ?? "") ? (s.mode as VcPermissionMode) : flagMode;
  return { permissionMode: mode, model: s.model, effort: s.effort };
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
