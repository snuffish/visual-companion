import { spawn } from "node:child_process";
import { CAPS, type BashResult } from "../../shared/protocol.js";

/** Same limit as Claude Code's `!` mode gives a command before it stops it. */
export const BASH_TIMEOUT_MS = 120_000;

export type ShellFn = (command: string, cwd: string, signal: AbortSignal) => Promise<BashResult>;

/** Keeps the end of long output: that is where errors and summaries are. */
export function capOutput(s: string, max: number = CAPS.message): string {
  return s.length > max ? "…" + s.slice(s.length - max) : s;
}

/**
 * Runs `command` with the user's shell in `cwd`, stdout and stderr interleaved as they arrive.
 * Stops it after BASH_TIMEOUT_MS or when `signal` aborts.
 */
export const runShell: ShellFn = (command, cwd, signal) =>
  new Promise((resolve) => {
    const shell = process.env.SHELL || "/bin/sh";
    const child = spawn(shell, ["-c", command], { cwd, stdio: ["ignore", "pipe", "pipe"], env: process.env });
    let out = "";
    let timedOut = false;
    const add = (b: Buffer) => {
      out = capOutput(out + b.toString("utf8"), CAPS.message * 2);
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const kill = () => child.kill("SIGTERM");
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, BASH_TIMEOUT_MS);
    signal.addEventListener("abort", kill, { once: true });
    const done = (exitCode: number | null, extra = "") => {
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
      resolve({ command, output: capOutput(out + extra), exitCode, timedOut });
    };
    child.on("error", (e) => done(null, `${out ? "\n" : ""}${e.message}`));
    child.on("close", (code) => done(code));
  });

const escapeTags = (s: string) => s.replace(/<\/(bash-input|bash-stdout|bash-stderr)>/g, "<\\/$1>");

/** The text Claude sees: Claude Code's own `!` mode wrappers, so the model reads it the same way. */
export function bashContext(r: BashResult): string {
  const status = r.timedOut ? "\n(stopped after 2 minutes)" : r.exitCode ? `\n(exit code ${r.exitCode})` : "";
  return `<bash-input>${escapeTags(r.command)}</bash-input>\n<bash-stdout>${escapeTags(r.output)}${status}</bash-stdout><bash-stderr></bash-stderr>`;
}
