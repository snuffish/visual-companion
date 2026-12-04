import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * One app server per forked session: a second `vc --fork <id>` is refused while the first runs.
 * Returns the release function.
 */
export function lockFork(root: string, id: string, pid = process.pid): () => void {
  const dir = join(root, ".visual-companion", "locks");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${id}.pid`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, String(pid), { flag: "wx", mode: 0o600 });
      return () => rmSync(file, { force: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const owner = Number(readFileSync(file, "utf8"));
      if (Number.isInteger(owner) && owner > 0 && alive(owner)) {
        throw new Error(`Session ${id} is already open in vc (pid ${owner}). Use that browser tab, or stop it first.`);
      }
      rmSync(file, { force: true });
    }
  }
  throw new Error(`Could not lock session ${id}`);
}
