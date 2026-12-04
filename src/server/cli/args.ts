import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CAPS, PERMISSION_MODES, type VcPermissionMode } from "../../shared/protocol.js";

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
  /** `--dev`: rebuild src/web and src/runtime on save and reload the open pages. */
  dev: boolean;
  /** `vc show <file>`: send one screen to the running vc and print the answer. */
  show: { file: string; port: number | null; timeoutSec: number | null } | null;
  /** `vc decisions [--all]`: print this repo's decision log; `revoke`: mark a record revoked. */
  decisions: { all: boolean; revoke?: { id: string; reason: string } } | null;
  /** `vc why <path[:line] | NNNN> [--json]`: the decision records behind a file, a line or a number. */
  why: { target: string; json: boolean } | null;
};

export const USAGE = `Usage: vc [--fork <session-id> | --continue [--force]] [--brief <text|path>] [--no-open] [--port <n>] [--permission-mode <mode>] [--dev]
       vc show <file.html> [--port <n>] [--timeout <seconds>]
       vc decisions [--all]
       vc decisions revoke <NNNN> --reason <text>
       vc why <path[:line] | NNNN> [--json]
       vc doctor

  show            Send one screen to the vc running for this repository, wait until the user presses Send,
                  and print show_screen's JSON. --port picks a vc when several run; --timeout gives up after
                  that many seconds. Exit 0 sent, 3 not sent (superseded, cancelled, timed out), 1 error.
  decisions       Print the decision log of this repository's last vc session as markdown;
                  --all prints every vc session of the repository, oldest first.
                  revoke marks decision record NNNN in docs/decisions revoked, with the reason.
  why             Print the active decision records that own a file, newest first; with :line, the ones
                  whose build wrote that line (git blame); with a record number, that record.
  doctor          Check this machine's setup (Node, build, token, Claude Code, Chrome, folders) and exit.

  --fork <id>     Continue a Claude Code CLI session in the browser (it forks; stop using the original).
  --continue      Resume the last vc session of this folder in place. After Back to CLI it forks instead,
                  since the terminal may be using that session; --force resumes it in place anyway.
  --brief <x>     First message to Claude: text, or a path to a file holding it.
  --no-open       Print the URL; don't open a browser.
  --port <n>      Port on 127.0.0.1 (default: any free port).
  --permission-mode <mode>
                  ${PERMISSION_MODES.join(" | ")}; default: your settings' defaultMode.
                  "default" asks before every tool your rules don't allow.
  --dev           For working on vc itself: rebuilds the app and the screen runtime on save and reloads
                  the open page. Changes under src/server/ still need a restart.

vc always binds 127.0.0.1; there is no --host.`;

export function parseArgs(argv: string[]): VcArgs {
  const out: VcArgs = { fork: null, continue: false, force: false, brief: null, open: true, port: 0, help: false, doctor: false, permissionMode: null, dev: false, show: null, decisions: null, why: null };
  if (argv[0] === "show") {
    out.show = parseShow(argv.slice(1));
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
    if (rest.some((a) => a !== "--all")) throw new UsageError("vc decisions takes only --all");
    out.decisions = { all: rest.length > 0 };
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
  const needed = [join(root, "dist", "web", "index.html"), join(root, "dist", "runtime", "runtime.js")];
  if (needed.every((f) => existsSync(f))) return null;
  return `vc: the web app is not built on this machine.\nBuild it once:\n  npm --prefix ${root} ci\n  npm --prefix ${root} run build`;
}
