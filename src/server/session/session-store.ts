import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// The layout vc keeps under an artifact root, in one place:
//   <root>/.visual-companion/<app-session-id>/   one vc run: screens.jsonl, results.jsonl, contract-*.json, content/
//   <root>/.visual-companion/{locks,running}/     and last-session.json: vc's own bookkeeping

/** The folder under an artifact root that holds every vc run's session folder. */
export const VC_DIR = ".visual-companion";
/** Which screens ran under which Claude Code session, and how each closed (ScreenLogLine). */
export const SCREENS_LOG = "screens.jsonl";
/** Every pick and event of a run, oldest first (the decision log). */
export const RESULTS_LOG = "results.jsonl";
/** A mockup's saved build contract, beside the logs. */
export const contractFile = (screen: string) => `contract-${screen.replace(/\.html$/, "")}.json`;
export const isContractFile = (name: string) => /^contract-.+\.json$/.test(name);

/** `<root>/.visual-companion`, absolute. */
export const vcDir = (root: string) => resolve(root, VC_DIR);

/** Every app-session folder under the artifact roots: `<root>/.visual-companion/<id>/`. */
export function appSessionDirs(roots: string[]): string[] {
  const out: string[] = [];
  for (const root of new Set(roots)) {
    const base = vcDir(root);
    let dirs: string[];
    try {
      dirs = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      continue;
    }
    for (const d of dirs) out.push(join(base, d));
  }
  return out;
}

/** Every object line of a jsonl file, oldest first. A missing file reads as empty; a torn line (a crash mid-write) is skipped. */
export function readJsonl<T = Record<string, unknown>>(path: string): T[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const out: T[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) out.push(v as T);
    } catch {
      // a torn line: skip it
    }
  }
  return out;
}
