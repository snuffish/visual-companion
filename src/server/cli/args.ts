import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CAPS, HOST_SESSION_ID, PERMISSION_MODES, appContinueUrl, type BackTo, type ReturnTarget, type VcPermissionMode } from "../../shared/protocol.js";

export class UsageError extends Error {}

/** Modes `vc` accepts; bypassPermissions and dontAsk are left out on purpose (shared with the switcher). */
export { PERMISSION_MODES, type VcPermissionMode } from "../../shared/protocol.js";

export type VcArgs = {
  fork: string | null;
  /** Resume the last vc session of this folder (`--continue`). */
  continue: boolean;
  /** With --continue: resume in place even after Back to CLI. */
  force: boolean;
  brief: string | null;
  open: boolean;
  port: number;
  help: boolean;
  /** `vc doctor`: check this machine's setup and exit. */
  doctor: boolean;
  permissionMode: VcPermissionMode | null;
  /** `--return-to`: where Back hands the session over; null: detected from how vc was started (returnTargetOf). */
  returnTo: ReturnTarget | null;
  /** `--back-to`: with --fork, which session Back hands over; null: the original. */
  backTo: BackTo | null;
  /** `--dev`: rebuild src/web and src/runtime on save and reload the open pages. */
  dev: boolean;
  /** `vc show <file>`: send one screen to the running vc and print the answer. */
  show: { file: string; port: number | null; timeoutSec: number | null } | null;
  /** `vc decisions [--all]`: print this repo's decision log; `revoke`: mark a record revoked. */
  decisions: { all: boolean; records?: boolean; revoke?: { id: string; reason: string } } | null;
  /** `vc why <path[:line] | NNNN> [--json]`: the decision records behind a file, a line or a number. */
  why: { target: string; json: boolean } | null;
  /** `vc check`: decision records against the code, for CI. */
  check: CheckArgs | null;
  /** `vc mcp [--dir <path>]`: vc's cards as an MCP Apps server over stdio, for other hosts. */
  mcp: { dir: string | null; inbox: boolean } | null;
};

export type CheckArgs = {
  base: string | null;
  url: string | null;
  /** Match points a live shot may drop below the approved one. */
  tolerance: number;
  only: string[] | null;
  failOnWarn: boolean;
  json: boolean;
};

export const USAGE = `Usage: vc [--fork <session-id> | --continue [--force]] [--brief <text|path>] [--no-open] [--port <n>] [--permission-mode <mode>] [--return-to cli|desktop] [--back-to original|copy] [--dev]
       vc show <file.html> [--port <n>] [--timeout <seconds>]
       vc decisions [--all | --records]
       vc decisions revoke <NNNN> --reason <text>
       vc why <path[:line] | NNNN> [--json]
       vc check [--base <ref>] [--url <http://localhost:PORT>] [--tolerance <points>] [--only <NNNN,…>] [--fail-on warn] [--json]
       vc mcp [--dir <path>] [--no-inbox]
       vc doctor

  show            Send one screen to the vc running for this repository, wait until the user presses Send,
                  and print show_screen's JSON. --port picks a vc when several run; --timeout gives up after
                  that many seconds. Exit 0 sent, 3 not sent (superseded, cancelled, timed out), 1 error.
  decisions       Print the decision log of this repository's last vc session as markdown;
                  --all prints every vc session of the repository, oldest first; --records lists the decision
                  records in docs/decisions instead (active, superseded, revoked, legacy).
                  revoke marks decision record NNNN in docs/decisions revoked, with the reason.
  why             Print the active decision records that own a file, newest first; with :line, the ones
                  whose build wrote that line (git blame); with a record number, that record.
  check           Check the decision records in docs/decisions, for CI; needs no Claude and no token.
                  Always: every record is valid, its mockup copy is there, supersede links point both ways.
                  --base: files changed since that ref which an active record owns are warnings.
                  --url: shoots each active record's mockup and its page on that origin (loopback only) at
                  the recorded widths and themes; drift when a contract row fails or the match drops more
                  than --tolerance points (default 2) below the approved one. --fail-on warn makes warnings
                  fail too. Exit 0 ok, 1 drift, 2 setup error. On GitHub Actions it prints annotations.
  mcp             Serve vc's cards to an MCP Apps host (Claude desktop, VS Code) over stdio: the host starts it
                  and shows show_card's cards inline in its chat. --dir names the project folder whose vc folder
                  logs the answers (default: the folder it starts in). While vc runs for that project, each card
                  also waits in vc's inbox and the first answer, there or in the host, counts; --no-inbox turns
                  that off.
  doctor          Check this machine's setup (Node, build, token, Claude Code, Chrome, folders) and exit.

  --fork <id>     Continue a Claude Code session in the browser as a copy; the original is left as it was, and
                  ⟲ Back returns to it with a hand-back note (handback.md) of what was decided.
  --continue      Resume the last vc session of this folder in place. After Back to CLI it forks instead,
                  since the terminal may be using that session; --force resumes it in place anyway.
  --brief <x>     First message to Claude: text, or a path to a file holding it.
  --no-open       Print the URL; don't open a browser.
  --port <n>      Port on 127.0.0.1 (default: any free port).
  --permission-mode <mode>
                  ${PERMISSION_MODES.join(" | ")}; default: your settings' defaultMode.
                  "default" asks before every tool your rules don't allow.
  --return-to <x> Where ⟲ Back hands the session over: cli (a claude --resume command) or desktop (opens it
                  in the Claude desktop app). Default: desktop when vc is started from a desktop-app session
                  (CLAUDE_CODE_ENTRYPOINT=claude-desktop), else cli.
  --back-to <x>   With --fork: original (default) returns to the session vc was started from; copy hands
                  over vc's copy instead, and the original is then the older one.
  --dev          For working on vc itself: rebuilds the app and the screen runtime on save and reloads
                  the open page. Changes under src/server/ still need a restart.

vc always binds 127.0.0.1; there is no --host.`;

export function parseArgs(argv: string[]): VcArgs {
  const out: VcArgs = { fork: null, continue: false, force: false, brief: null, open: true, port: 0, help: false, doctor: false, permissionMode: null, returnTo: null, backTo: null, dev: false, show: null, decisions: null, why: null, check: null, mcp: null };
  if (argv[0] === "mcp") {
    out.mcp = parseMcp(argv.slice(1));
    return out;
  }
  if (argv[0] === "show") {
    out.show = parseShow(argv.slice(1));
    return out;
  }
  if (argv[0] === "check") {
    out.check = parseCheck(argv.slice(1));
    return out;
  }
  if (argv[0] === "why") {
    const rest = argv.slice(1);
    const json = rest.includes("--json");
    const targets = rest.filter((a) => a !== "--json");
    if (targets.some((a) => a.startsWith("--"))) throw new UsageError(`Unknown argument for vc why: ${targets.find((a) => a.startsWith("--"))}`);
    if (targets.length !== 1) throw new UsageError("vc why takes one file (path or path:line) or one record number");
    out.why = { target: targets[0]!, json };
    return out;
  }
  if (argv[0] === "decisions" && argv[1] === "revoke") {
    out.decisions = { all: false, revoke: parseRevoke(argv.slice(2)) };
    return out;
  }
  if (argv[0] === "decisions") {
    const rest = argv.slice(1);
    if (rest.length > 1 || rest.some((a) => a !== "--all" && a !== "--records")) throw new UsageError("vc decisions takes only --all or --records");
    out.decisions = rest[0] === "--records" ? { all: false, records: true } : { all: rest.length > 0 };
    return out;
  }
  if (argv[0] === "doctor") {
    if (argv.length > 1) throw new UsageError("vc doctor takes no arguments");
    out.doctor = true;
    return out;
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const flag = eq > 0 ? a.slice(0, eq) : a;
    const inline = eq > 0 ? a.slice(eq + 1) : undefined;
    const take = (): string => {
      if (inline !== undefined) return inline;
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new UsageError(`${flag} needs a value`);
      i++;
      return v;
    };
    switch (flag) {
      case "--fork":
        out.fork = take();
        break;
      case "--brief":
        out.brief = take();
        break;
      case "--port": {
        const p = Number(take());
        if (!Number.isInteger(p) || p < 0 || p > 65535) throw new UsageError("--port must be 0-65535");
        out.port = p;
        break;
      }
      case "--permission-mode": {
        const m = take();
        if (!(PERMISSION_MODES as readonly string[]).includes(m)) throw new UsageError(`--permission-mode must be one of: ${PERMISSION_MODES.join(", ")}`);
        out.permissionMode = m as VcPermissionMode;
        break;
      }
      case "--return-to": {
        const t = take();
        if (t !== "cli" && t !== "desktop") throw new UsageError("--return-to must be cli or desktop");
        out.returnTo = t;
        break;
      }
      case "--back-to": {
        const t = take();
        if (t !== "original" && t !== "copy") throw new UsageError("--back-to must be original or copy");
        out.backTo = t;
        break;
      }
      case "--no-open":
        out.open = false;
        break;
      case "--continue":
        out.continue = true;
        break;
      case "--force":
        out.force = true;
        break;
      case "--dev":
        out.dev = true;
        break;
      case "--host":
        throw new UsageError("vc binds 127.0.0.1 only; --host is not supported.");
      case "-h":
      case "--help":
        out.help = true;
        break;
      default:
        throw new UsageError(`Unknown argument: ${a}`);
    }
  }
  if (out.continue && out.fork) throw new UsageError("--continue and --fork cannot be used together");
  if (out.force && !out.continue) throw new UsageError("--force only goes with --continue");
  return out;
}

function parseMcp(argv: string[]): NonNullable<VcArgs["mcp"]> {
  const out: NonNullable<VcArgs["mcp"]> = { dir: null, inbox: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--no-inbox") out.inbox = false;
    else if (a === "--dir" && out.dir === null && argv[i + 1] && !argv[i + 1]!.startsWith("-")) {
      const dir = argv[++i]!;
      if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new UsageError(`vc mcp --dir: ${dir} is not a folder`);
      out.dir = dir;
    } else throw new UsageError("vc mcp takes only --dir <path> and --no-inbox");
  }
  return out;
}

function parseShow(argv: string[]): NonNullable<VcArgs["show"]> {
  const out: NonNullable<VcArgs["show"]> = { file: "", port: null, timeoutSec: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const flag = eq > 0 ? a.slice(0, eq) : a;
    const take = (): string => {
      if (eq > 0) return a.slice(eq + 1);
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new UsageError(`${flag} needs a value`);
      i++;
      return v;
    };
    if (flag === "--port") {
      const p = Number(take());
      if (!Number.isInteger(p) || p < 1 || p > 65535) throw new UsageError("--port must be 1-65535");
      out.port = p;
    } else if (flag === "--timeout") {
      const s = Number(take());
      if (!Number.isFinite(s) || s <= 0) throw new UsageError("--timeout must be a number of seconds above 0");
      out.timeoutSec = s;
    } else if (a.startsWith("-")) {
      throw new UsageError(`Unknown argument for vc show: ${a}`);
    } else if (out.file) {
      throw new UsageError("vc show takes one screen file");
    } else {
      out.file = a;
    }
  }
  if (!out.file) throw new UsageError("vc show needs a screen file, e.g. vc show layout.html");
  if (!/\.html$/i.test(out.file)) throw new UsageError("the screen file must end in .html");
  return out;
}

function parseCheck(argv: string[]): CheckArgs {
  const out: CheckArgs = { base: null, url: null, tolerance: 2, only: null, failOnWarn: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const flag = eq > 0 ? a.slice(0, eq) : a;
    const take = (): string => {
      if (eq > 0) return a.slice(eq + 1);
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new UsageError(`${flag} needs a value`);
      i++;
      return v;
    };
    switch (flag) {
      case "--base":
        out.base = take();
        break;
      case "--url":
        out.url = take();
        break;
      case "--tolerance": {
        const t = Number(take());
        if (!Number.isFinite(t) || t < 0 || t > 100) throw new UsageError("--tolerance must be 0-100 match points");
        out.tolerance = t;
        break;
      }
      case "--only": {
        const ids = take().split(",").map((x) => x.trim()).filter(Boolean);
        if (!ids.length || ids.some((x) => !/^\d{1,4}$/.test(x))) throw new UsageError("--only takes record numbers, e.g. --only 0003,0007");
        out.only = ids.map((x) => x.padStart(4, "0"));
        break;
      }
      case "--fail-on": {
        const v = take();
        if (v !== "warn" && v !== "error") throw new UsageError("--fail-on takes warn or error");
        out.failOnWarn = v === "warn";
        break;
      }
      case "--json":
        out.json = true;
        break;
      default:
        throw new UsageError(`Unknown argument for vc check: ${a}`);
    }
  }
  return out;
}

function parseRevoke(argv: string[]): { id: string; reason: string } {
  let id = "";
  let reason: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--reason" || a.startsWith("--reason=")) {
      const v = a.startsWith("--reason=") ? a.slice("--reason=".length) : argv[++i];
      if (v === undefined) throw new UsageError("--reason needs a value");
      reason = v;
    } else if (a.startsWith("-")) throw new UsageError(`Unknown argument for vc decisions revoke: ${a}`);
    else if (id) throw new UsageError("vc decisions revoke takes one record number");
    else id = a;
  }
  if (!/^\d{1,4}$/.test(id)) throw new UsageError("vc decisions revoke needs a record number, e.g. vc decisions revoke 0003 --reason \"…\"");
  if (!reason?.trim()) throw new UsageError("vc decisions revoke needs --reason \"why\"");
  return { id: id.padStart(4, "0"), reason: reason.replace(/\s+/g, " ").trim().slice(0, 500) };
}

/**
 * Where Back returns to: `--return-to`, else the desktop app when vc was started from one of its
 * sessions (it sets CLAUDE_CODE_ENTRYPOINT=claude-desktop for the commands it runs), else the terminal.
 */
export function returnTargetOf(flag: ReturnTarget | null, env: NodeJS.ProcessEnv = process.env): ReturnTarget {
  return flag ?? (env.CLAUDE_CODE_ENTRYPOINT === "claude-desktop" ? "desktop" : "cli");
}

/**
 * The desktop link that opens the original session in place: vc forks the desktop session it was started
 * from, whose host id the app passes to its commands (CLAUDE_CODE_HOST_SESSION_ID=local_<id>). Null for
 * another session, or outside the app: Back then uses the resume link.
 */
export function originAppUrlOf(fork: string | null, env: NodeJS.ProcessEnv = process.env): string | null {
  const host = env.CLAUDE_CODE_HOST_SESSION_ID;
  if (!fork || env.CLAUDE_CODE_SESSION_ID !== fork || !host || !HOST_SESSION_ID.test(host)) return null;
  return appContinueUrl(host);
}

/** `--brief` is a file when such a file exists, else the text itself. */
export function readBrief(brief: string): string {
  let text = brief;
  if (existsSync(brief) && statSync(brief).isFile()) text = readFileSync(brief, "utf8");
  if (!text.trim()) throw new UsageError("--brief is empty");
  if (text.length > CAPS.message) throw new UsageError(`--brief is longer than ${CAPS.message} characters`);
  return text;
}

/** null when the build is there, else the message `vc` prints before exiting 1. */
export function missingBuild(root: string): string | null {
  const needed = [join(root, "dist", "web", "index.html"), join(root, "dist", "runtime", "runtime.js"), join(root, "dist", "runtime", "live.js")];
  if (needed.every((f) => existsSync(f))) return null;
  return `vc: the web app is not built on this machine.\nBuild it once:\n  npm --prefix ${root} ci\n  npm --prefix ${root} run build`;
}
