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
import { historyMessages, listHistory, rewindPoint, searchHistory, storedMessages } from "../session/history.js";
import { Hub } from "../session/hub.js";
import { SessionRunner, type LaunchSpec } from "../session/session-runner.js";
import { IdleWatch, installStopHandlers } from "./lifecycle.js";
import { lockFork } from "./lock.js";
import { openAppLink, openBrowser } from "./open.js";
import { screenCounts } from "../screens/screen-log.js";
import { SessionFiles } from "../session/session-files.js";
import { MAIN_ASKER, showScreenServer } from "../screens/show-screen.js";
import { AskerIndex } from "../agent/askers.js";
import { CompareBrowser, resolveChrome } from "../screens/browser.js";
import { compareScreen } from "../screens/compare.js";
import { codeSince } from "../screens/compare-code.js";
import { diffScreens } from "../screens/screen-diff.js";
import { cropDrawings, type DrawingShape } from "../screens/drawings.js";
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
  let args: ReturnType<typeof parseArgs>;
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
  /** The session this run starts on is locked: a second vc on it is refused. */
  let startLock: { id: string; release: () => void } | null = null;
  const lockId = startFork ?? startResume;
  if (lockId) {
    try {
      startLock = { id: lockId, release: lockFork(artifacts, lockId) };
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
  let stopping = false;
  /** This run's entry for `vc show`; it follows the session to another repo. */
  let runFile: RunFile | null = null;

  /** Which subagent made each vc tool call (D4's inbox tags). */
  const askers = new AskerIndex();
  /** Where ⟲ Back hands over; it stays the same across session switches in this run. */
  const returnTo = returnTargetOf(args.returnTo);
  /** Which session Back hands over when vc runs a copy: the original by default. */
  const backTo = args.backTo ?? "original";
  const originUrl = originAppUrlOf(args.fork);
  // The History search covers the sessions the panel lists; a newer search stops the one before it.
  let listed: string[] = [];
  let searches = 0;
  const hub = new Hub({
    files,
    // `origin`: the session this run's copy came from; a fork from History changes it, a rewind or new session keeps it.
    context: { cwd, forkOf: startFork, sessionId: startResume, returnTo, origin: startFork, ...(startResume ? { resumed: true } : {}) },
    backTo,
    originApp: args.fork && originUrl ? { sessionId: args.fork, url: originUrl } : null,
    settings: { mode: args.permissionMode },
    screenUrl: (id) => server!.screenUrl(id),
    onClientsChanged: (n) => idle.setClients(n),
    onBusyChanged: (b) => idle.setBusy(b),
    openApp: (url) => openAppLink(url),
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
    onSwitch: (target) => runner.switchTo(target),
    frameCss: () => server!.frameCss(),
    // The compare view's notes: drawn boxes cropped as show_screen crops them.
    cropScreen: (file, shapes) => drawings(file, shapes),
    // The compare view's Diff: two of this session's own screens, through compare_screen's browser.
    diffScreens: (before, after, width) =>
      diffScreens({ shoot: browser.shoot, mockupUrl: (id) => (hub.screens.html(id) === null ? null : server!.screenUrl(id)) }, before, after, width),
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

  const runner = new SessionRunner(
    {
      hub,
      files,
      newAgent,
      lock: (sessionCwdNow, id) => lockFork(artifactRoot(sessionCwdNow), id),
      artifactRoot: (c) => artifactRoot(c),
      sessionCwd: (id) => sessionCwd(id),
      historyMessages: (id) => historyMessages(id),
      rewindAt: async (t) => rewindPoint(await storedMessages(t.sessionId), t),
      moved: (c) => runFile?.move(artifactRoot(c), c, gitCommonDir(c)),
      stopping: () => stopping,
    },
    startLock,
  );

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
    if (reason !== "handed over") printResume(runner.agent?.sessionId ?? hub.context.sessionId, hub.context.cwd);
    runner.agent?.close();
    void browser.close();
    hub.stop(true);
    idle.stop();
    runner.release();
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
    crop: (url, shapes) => cropDrawings({ shoot: browser.shoot, screenUrl: (u) => u, dir: files.dir, kind: "page", stem: "live" }, url, shapes),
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

  await runner.start({ cwd, forkOf: startFork, resumeId: startResume, trusted: startFork ? true : cont ? cont.trusted : null, brief });
  return 0;

  /** The agent for one session; its callbacks act only while `live()` (the runner bumps a generation on every switch). */
  async function newAgent(target: LaunchSpec, effectiveTrust: boolean, live: () => boolean): Promise<Agent> {
    // The switcher's values carry into every new session: a rewind, fork or resume keeps them.
    const settings = launchSettings(hub.sessionSettings(), args.permissionMode);
    // The repository's active decision records: an index in the prompt, a note on the first edit of a file one owns.
    const recordsRoot = await repoRoot(target.cwd);
    let index = "";
    try {
      index = recordsIndex(recordsRoot);
    } catch (e) {
      process.stderr.write(`vc: could not read the decision records: ${(e as Error).message}\n`);
    }
    const hints = new DecisionHints();
    const a: Agent = new Agent(
      {
        claudePath: claudePath(),
        env: buildSdkEnv(process.env, token),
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
    return a;
  }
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
