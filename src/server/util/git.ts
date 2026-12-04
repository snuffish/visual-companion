import { execFile } from "node:child_process";

/** Commit `HEAD` points at in `cwd`, or null when that is not a git checkout (or git is slow or missing). */
export function headSha(cwd: string, timeoutMs = 2000): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile("git", ["-C", cwd, "rev-parse", "HEAD"], { timeout: timeoutMs, encoding: "utf8" }, (err, out) => {
        const sha = String(out ?? "").trim();
        resolve(!err && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null);
      });
    } catch {
      resolve(null);
    }
  });
}
