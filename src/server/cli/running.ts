import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive } from "../util/process.js";
import { VC_DIR } from "../session/session-store.js";

/**
 * A running vc, as `vc show` finds it: `<artifact-root>/.visual-companion/running/<pid>.json`.
 * The token is the only key to `POST /api/show`, so the file is 0600 in a 0700 folder.
 */
export type RunInfo = {
  pid: number;
  port: number;
  token: string;
  /** The folder the session runs in. */
  cwd: string;
  /** Git common dir of `cwd`, or null outside git: repos with the same folder name share an artifact root. */
  repo: string | null;
  at: number;
};

export const runningDir = (root: string) => join(root, VC_DIR, "running");

function write(root: string, info: RunInfo): string {
  const dir = runningDir(root);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const path = join(dir, `${info.pid}.json`);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(info) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
  return path;
}

export type RunFile = {
  /** The session moved to a folder of another repo: the file moves to that repo's artifact root. */
  move: (root: string, cwd: string, repo: string | null) => void;
  release: () => void;
};

/** Writes this run's file; `release` removes it (on shutdown). */
export function writeRunFile(root: string, info: RunInfo): RunFile {
  let current = { root, info, path: write(root, info) };
  let released = false;
  return {
    move: (next, cwd, repo) => {
      if (released) return;
      const info = { ...current.info, cwd, repo, at: Date.now() };
      if (next === current.root) {
        current = { root: next, info, path: write(next, info) };
        return;
      }
      const path = write(next, info);
      rmSync(current.path, { force: true });
      current = { root: next, info, path };
    },
    release: () => {
      released = true;
      rmSync(current.path, { force: true });
    },
  };
}

function parse(text: string): RunInfo | null {
  try {
    const v = JSON.parse(text) as Partial<RunInfo>;
    if (!Number.isInteger(v.pid) || !Number.isInteger(v.port) || typeof v.token !== "string" || typeof v.cwd !== "string") return null;
    return { pid: v.pid!, port: v.port!, token: v.token, cwd: v.cwd, repo: typeof v.repo === "string" ? v.repo : null, at: typeof v.at === "number" ? v.at : 0 };
  } catch {
    return null;
  }
}

/**
 * The vc runs of this repo, oldest first. Files of dead processes are removed; files of another repo
 * that shares the artifact root (same folder name) are skipped. `repo` null matches runs outside git.
 */
export function listRunning(root: string, repo: string | null, isAlive: (pid: number) => boolean = alive): RunInfo[] {
  const dir = runningDir(root);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => /^\d+\.json$/.test(n));
  } catch {
    return [];
  }
  const out: RunInfo[] = [];
  for (const n of names) {
    const path = join(dir, n);
    let info: RunInfo | null;
    try {
      info = parse(readFileSync(path, "utf8"));
    } catch {
      continue;
    }
    if (!info || !isAlive(info.pid)) {
      rmSync(path, { force: true });
      continue;
    }
    if (info.repo !== repo) continue;
    out.push(info);
  }
  return out.sort((a, b) => a.at - b.at);
}
