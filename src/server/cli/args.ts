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
};

export const USAGE = `Usage: vc [--fork <session-id> | --continue [--force]] [--brief <text|path>] [--no-open] [--port <n>] [--permission-mode <mode>] [--dev]
       vc doctor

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
  const out: VcArgs = { fork: null, continue: false, force: false, brief: null, open: true, port: 0, help: false, doctor: false, permissionMode: null, dev: false };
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
