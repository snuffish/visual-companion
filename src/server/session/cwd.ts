import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const PROJECTS_ROOT = join(homedir(), ".claude", "projects");

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Finds `<projects>/*\/<id>.jsonl`. Project dir names are lossy (`-` stands for `/` and `.`),
 * so the cwd is read from the transcript, never decoded from the dir name.
 */
export function findTranscript(id: string, root = PROJECTS_ROOT): string {
  if (!SESSION_ID.test(id)) throw new Error(`"${id}" is not a session id`);
  const hits = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => join(root, d.name, `${id}.jsonl`))
    .filter((f) => existsSync(f));
  if (hits.length === 0) throw new Error(`No transcript for session ${id} under ${root}`);
  if (hits.length > 1) throw new Error(`Session ${id} has ${hits.length} transcripts: ${hits.join(", ")}`);
  return hits[0]!;
}

/** cwd of the first record that has one. */
export function transcriptCwd(file: string): string {
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let rec: unknown;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    const cwd = (rec as { cwd?: unknown }).cwd;
    if (typeof cwd === "string" && cwd) return cwd;
  }
  throw new Error(`No cwd in ${file}`);
}

export function sessionCwd(id: string, root = PROJECTS_ROOT): string {
  return transcriptCwd(findTranscript(id, root));
}
