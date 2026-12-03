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
import { Hub } from "./hub.js";
import { IdleWatch, installStopHandlers } from "./lifecycle.js";
import { lockFork } from "./lock.js";
import { openBrowser } from "./open.js";
import { SessionFiles } from "./session-files.js";
import { showScreenServer } from "./show-screen.js";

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
    hub.stop();
    idle.stop();
    releaseLock();
    const done = () => process.exit(process.exitCode ?? 0);
    setTimeout(done, 3000).unref();
    void server?.close().then(done, done);
  };
  const idle = new IdleWatch(() => shutdown("idle for 4 hours"));
  installStopHandlers(process, shutdown);

  server = new AppServer({ hub, key: newSecret(), screenCap: newSecret(), webDist: join(root, "web", "dist"), contentDir: files.content });
  await server.listen(args.port);
  process.stdout.write(`Visual Companion: ${server.url}\n`);
  if (args.fork) {
    process.stdout.write(`This app now continues session ${args.fork} as a fork. Stop using the original terminal session.\n`);
  }
  if (args.open && !openBrowser(server.url)) process.stdout.write("Open the URL above in your browser.\n");

  const trusted = args.fork ? true : await hub.cards.askTrust(cwd);
  if (stopping) return 0;
  if (!args.fork) hub.notice(trusted ? "Loaded this folder's project settings." : "Running with your user settings only.");

  const env = buildSdkEnv(process.env, token);
  const sdkHub = hub;
  agent = new Agent(
    {
      claudePath: claudePath(),
      env,
      cwd,
      forkOf: args.fork,
      trusted,
      appendPrompt,
      permissionMode: args.permissionMode,
      mcp: showScreenServer(hub.screens),
      canUseTool: hub.cards.canUseTool,
    },
    {
      onReady: () => {
        sdkHub.setAuth("subscription");
        sdkHub.attachAgent(agent!);
        if (brief) {
          sdkHub.addChat({ kind: "user", text: brief });
          sdkHub.setBusy(true);
          agent!.send(brief);
        }
      },
      onMessage: (msg) => {
        if (msg.type === "system" && msg.subtype === "init") sdkHub.setContext({ sessionId: msg.session_id });
        sdkHub.onAgentMessage(msg);
      },
      onAuthFailed: (e) => {
        sdkHub.setAuth("failed");
        sdkHub.notice(e.message);
        process.stderr.write(`vc: ${e.message}\n`);
      },
      onBusy: (b) => sdkHub.setBusy(b),
      onExit: (e) => {
        if (stopping) return;
        sdkHub.notice(e ? `Claude Code stopped: ${e.message}` : "Claude Code stopped.");
        sdkHub.stop();
      },
    },
  );
  await agent.start();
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
