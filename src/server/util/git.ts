import { execFile, execFileSync } from "node:child_process";

/** Absolute git common dir of `cwd` (shared by every worktree of a repo), or null outside git. */
export function gitCommonDir(cwd: string): string | null {
  try {
    return (
      execFileSync("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || null
    );
  } catch {
    return null;
  }
}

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

/**
 * Whether `ref` can go to git as a revision argument: non-empty, and not starting with `-`, which git
 * would parse as an option (`--output=<file>` writes a file). git itself still judges whether it exists.
 */
export function isRefArg(ref: string): boolean {
  return ref.length > 0 && !ref.startsWith("-") && !/[\0\n]/.test(ref);
}

/** `git -C cwd <args>` output lines; null when git fails (not a checkout, unknown commit, git missing). */
export function gitLines(cwd: string, args: string[], timeoutMs = 5000): Promise<string[] | null> {
  return new Promise((resolve) => {
    try {
      execFile("git", ["-C", cwd, ...args], { timeout: timeoutMs, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (err, out) => {
        if (err) resolve(null);
        else resolve(String(out ?? "").split("\n").filter((l) => l.length > 0));
      });
    } catch {
      resolve(null);
    }
  });
}

/**
 * Files changed since `base`, relative to the repository root: the files of this branch's own commits
 * since then (first parent, merges left out, so a branch merged in does not count) and what is not
 * committed yet. null when git cannot tell.
 */
export async function changedSince(root: string, base: string): Promise<string[] | null> {
  if (!isRefArg(base)) return null;
  const committed = await gitLines(root, ["log", "--first-parent", "--no-merges", "--no-renames", "--name-only", "--format=", `${base}..HEAD`, "--"]);
  const uncommitted = await gitLines(root, ["diff", "--name-only", "--no-renames", "HEAD", "--"]);
  if (committed === null || uncommitted === null) return null;
  return [...new Set([...committed, ...uncommitted])].sort();
}

/** Files git does not track and does not ignore, relative to the repository root. */
export async function untrackedFiles(root: string): Promise<string[]> {
  return (await gitLines(root, ["ls-files", "--others", "--exclude-standard"])) ?? [];
}
