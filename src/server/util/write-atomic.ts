import { renameSync, rmSync, writeFileSync } from "node:fs";

/** Writes `text` to a temp file beside `path`, then renames it over `path`: a reader sees the old file or the new one, never half of one. */
export function writeAtomic(path: string, text: string, mode?: number): void {
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text, mode === undefined ? undefined : { mode });
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}
