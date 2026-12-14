import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive, processStart } from "../util/process.js";
import { VC_DIR } from "../session/session-store.js";

/** The lock file's text: the owner's pid and its start time, so a pid reused after a crash is not taken for it. */
const lockText = (pid: number) => `${pid} ${processStart(pid) ?? ""}`.trim();

/** Whether the process a lock file names still runs: same pid and, when recorded, same start time. */
function ownerAlive(text: string): number | null {
  const [pidPart, ...start] = text.trim().split(" ");
  const pid = Number(pidPart);
  if (!Number.isInteger(pid) || pid <= 0 || !alive(pid)) return null;
  const recorded = start.join(" ");
  // A lock written before start times were kept names only a pid: trust it.
  return !recorded || processStart(pid) === recorded ? pid : null;
}

/** Creates `file` with `text` in one step, never over an existing one: written beside it, then hard-linked in. */
function claim(file: string, text: string): boolean {
  const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  try {
    linkSync(tmp, file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    return false;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/**
 * One app server per forked session: a second `vc --fork <id>` is refused while the first runs.
 * The lock file is never seen half-written (claim), and a stale one is moved aside by rename before
 * this run claims the name, so two runs taking over the same stale lock cannot both win. Returns the
 * release function.
 */
export function lockFork(root: string, id: string, pid = process.pid): () => void {
  const dir = join(root, VC_DIR, "locks");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${id}.pid`);
  const text = lockText(pid);
  const busy = (owner: number) => new Error(`Session ${id} is already open in vc (pid ${owner}). Use that browser tab, or stop it first.`);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (claim(file, text)) return () => rmSync(file, { force: true });
    let seen: string;
    try {
      seen = readFileSync(file, "utf8");
    } catch {
      continue; // released meanwhile
    }
    const owner = ownerAlive(seen);
    if (owner !== null) throw busy(owner);
    // Stale: move it aside. Another run may have taken it over since it was read; then its lock is put back.
    const aside = `${file}.${randomBytes(6).toString("hex")}.stale`;
    try {
      renameSync(file, aside);
    } catch {
      continue;
    }
    const moved = readFileSync(aside, "utf8");
    if (moved !== seen) {
      const other = ownerAlive(moved);
      if (other !== null) {
        if (claim(file, moved)) {
          rmSync(aside, { force: true });
          throw busy(other);
        }
      }
    }
    rmSync(aside, { force: true });
  }
  throw new Error(`Could not lock session ${id}`);
}
