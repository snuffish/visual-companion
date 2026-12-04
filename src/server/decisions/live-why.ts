import { isAbsolute, resolve } from "node:path";
import type { LiveWhyRecord } from "../../shared/protocol.js";
import { activeRecords, loadRecords } from "./records.js";
import { repoPath, why, whyEntry, type Git, type WhyEntry } from "./why.js";

// D7, "Why is this here?" from the Live pane: the decision records behind an element the user picked.
// With a source hint (data-inspector-*, React's debug source) it is `why` on that file and line. Without
// one, the server hands the active rows that carry a selector to the pane, and the live frame tests the
// picked element against them on the real DOM (`el.closest(selector)`).

/** Rows offered to the frame at most; records with more selectors than this are cut. */
export const LIVE_WHY_MAX_ROWS = 200;

const asLive = (e: WhyEntry, mockup: boolean): LiveWhyRecord => ({
  id: e.id,
  topic: e.topic,
  picked: e.picked,
  recommended: e.recommended,
  followed: e.followed,
  ...(e.confidence ? { confidence: e.confidence } : {}),
  mockup,
  rows: e.rows,
});

/** The file a source hint names, relative to the repository root; null when it is outside it. */
export function sourcePath(root: string, cwd: string, file: string): string | null {
  const clean = file.replace(/^file:\/\//, "").replace(/[?#].*$/, "");
  return repoPath(root, cwd, isAbsolute(clean) ? clean : resolve(cwd, clean));
}

/** The records behind a source hint: `why` on its file (and line), newest first. */
export async function liveWhyBySource(root: string, cwd: string, source: { file: string; line?: number }, git?: Git): Promise<{ records: LiveWhyRecord[]; note: string | null }> {
  const rel = sourcePath(root, cwd, source.file);
  if (!rel) return { records: [], note: `${source.file} is outside the repository.` };
  const res = await why(root, rel, source.line && source.line > 0 ? source.line : null, git);
  const mockups = new Map(activeRecords(loadRecords(root)).map((f) => [f.record.id, Boolean(f.record.mockup.path)]));
  return { records: res.records.map((e) => asLive(e, mockups.get(e.id) ?? false)), note: res.records.length ? null : res.note };
}

/** Every active record with the rows that carry a selector, for the frame to test the picked element against. */
export function liveWhyCandidates(root: string): LiveWhyRecord[] {
  let left = LIVE_WHY_MAX_ROWS;
  const out: LiveWhyRecord[] = [];
  for (const f of activeRecords(loadRecords(root)).reverse()) {
    const rows = f.record.rows.filter((r) => r.selector).slice(0, Math.max(0, left));
    if (!rows.length) continue;
    left -= rows.length;
    const e = whyEntry(f, "file", null);
    out.push(asLive({ ...e, rows: rows.map((r) => ({ id: r.id, label: r.label, selector: r.selector! })) }, Boolean(f.record.mockup.path)));
  }
  return out;
}
