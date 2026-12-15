import { recommendationNote, type Confidence } from "../../shared/result-fields.js";
import { readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { activeRecords, findRecord, loadRecords, RECORDS_DIR, type DecisionRecord, type FoundRecord, type JsonRecord } from "./records.js";
import { gitLines } from "../util/git.js";
import { realish } from "../util/realish.js";

// "Why is this here?": the decision records that own a file, or a line of it. A record owns the files
// in its `code.files`. A line belongs to it when git blame says the line was written after the contract
// was agreed and no later than the commit that added the record (or at all, while the record is not
// committed yet). Without an agreed commit (outside git) only the file is matched.

export type WhyRow = { id: string; label: string; selector?: string };

export type WhyEntry = {
  id: string;
  status: DecisionRecord["status"];
  topic: string;
  date: string;
  record: string;
  picked: string[];
  recommended: string[];
  /** true followed, false overridden, null no recommendation or nothing picked. */
  followed: boolean | null;
  /** How sure Claude said it was of the recommendation, when it marked it (D6). */
  confidence: Confidence | null;
  message: string | null;
  scores: Record<string, Record<string, number>> | null;
  comments: { selector: string; note: string }[];
  mockup: string | null;
  supersedes: string | null;
  supersededBy: string | null;
  /** Rows whose label or selector name shows up in the file (or the line asked about). */
  rows: WhyRow[];
  /** How the record was matched: the file is in its list, or git blame put the line in its range. */
  match: "file" | "line";
};

export type WhyResult = {
  /** The file, relative to the repository root, or null when a record number was asked for. */
  path: string | null;
  line: number | null;
  records: WhyEntry[];
  /** Records written before records had JSON: never matched. */
  legacy: number;
  note: string | null;
};

/** `src/a.ts:12` → path and line; a bare path has no line. A Windows drive letter is not a line. */
export function parseWhyTarget(raw: string): { path: string; line: number | null } {
  const m = /^(.*):(\d+)$/.exec(raw);
  if (m && m[1]) return { path: m[1], line: Number(m[2]) };
  return { path: raw, line: null };
}

const toPosix = (p: string) => p.split(sep).join("/");

/**
 * The path relative to the repository root; null when it is outside it. Both sides are real paths: git
 * reports the root as one, while a cwd reached through a symlink (macOS `/var` → `/private/var`) is not.
 */
export function repoPath(root: string, cwd: string, path: string): string | null {
  const abs = resolve(cwd, path);
  // The file's own name stays as written: git tracks a symlink as itself, not as what it points at.
  const rel = relative(realish(root), join(realish(dirname(abs)), basename(abs)));
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return toPosix(rel);
}

/** The name a selector looks for: `#save` → `save`, `.cx-btn` → `cx-btn`, `[data-x="y"]` → `y`. */
function selectorNames(sel: string): string[] {
  return [...sel.matchAll(/[#.]([A-Za-z_][\w-]*)|="([^"]+)"/g)].map((m) => m[1] ?? m[2]!).filter((s) => s.length >= 3);
}

export function rowsIn(r: DecisionRecord, text: string): WhyRow[] {
  const low = text.toLowerCase();
  return r.rows
    .filter((row) => (row.label.trim().length >= 3 && low.includes(row.label.trim().toLowerCase())) || (row.selector ? selectorNames(row.selector).some((n) => text.includes(n)) : false))
    .map((row) => ({ id: row.id, label: row.label, ...(row.selector ? { selector: row.selector } : {}) }));
}

export function whyEntry(f: JsonRecord, match: WhyEntry["match"], text: string | null): WhyEntry {
  const r = f.record;
  const pick = r.pick;
  return {
    id: r.id,
    status: r.status,
    topic: r.topic,
    date: r.date,
    record: toPosix(join(RECORDS_DIR, f.md ?? f.json)),
    picked: pick?.choices.map((c) => (pick.labels?.[c] ? `${pick.labels[c]} (${c})` : c)) ?? [],
    recommended: pick?.recommended?.map((c) => (pick.labels?.[c] ? `${pick.labels[c]} (${c})` : c)) ?? [],
    followed: pick?.followedRecommendation ?? null,
    confidence: pick?.fields.confidence ?? null,
    message: pick?.message ?? null,
    scores: pick?.fields.scores ?? null,
    comments: pick?.comments ?? [],
    mockup: r.mockup.path ? toPosix(join(RECORDS_DIR, r.mockup.path)) : null,
    supersedes: r.supersedes ?? null,
    supersededBy: r.supersededBy ?? null,
    rows: text === null ? [] : rowsIn(r, text),
    match,
  };
}

export type Git = (root: string, args: string[]) => Promise<string[] | null>;
const defaultGit: Git = (root, args) => gitLines(root, args);

/** The commit that wrote `line` of `path` (git blame); "uncommitted" for a change not committed yet; null when git cannot say. */
export async function blameCommit(git: Git, root: string, path: string, line: number): Promise<string | null> {
  const out = await git(root, ["blame", "--porcelain", "-L", `${line},${line}`, "--", path]);
  const sha = out?.[0]?.split(" ")[0] ?? null;
  if (!sha || !/^[0-9a-f]{40,64}$/.test(sha)) return null;
  return /^0+$/.test(sha) ? "uncommitted" : sha;
}

const isAncestor = async (git: Git, root: string, a: string, b: string) => (await git(root, ["merge-base", "--is-ancestor", a, b])) !== null;

/** Whether the commit that wrote a line is in the record's range: after the agreed commit, up to the commit that added the record. */
export async function lineInRecord(git: Git, root: string, f: JsonRecord, commit: string): Promise<boolean | null> {
  const agreed = f.record.code.agreedHead;
  if (!agreed) return null;
  const added = (await git(root, ["log", "--diff-filter=A", "--format=%H", "-1", "--", join(RECORDS_DIR, f.json)]))?.[0] ?? null;
  if (commit === "uncommitted") return added === null;
  if (commit === agreed || (await isAncestor(git, root, commit, agreed))) return false;
  if (!(await isAncestor(git, root, agreed, commit))) return false;
  return added === null || commit === added || (await isAncestor(git, root, commit, added));
}

/**
 * The active records that own `path` (relative to the repository root), newest first. With a line,
 * only those whose range holds the commit that wrote it; file matches are kept when no record can say.
 */
export async function why(root: string, path: string, line: number | null, git: Git = defaultGit): Promise<WhyResult> {
  const found = loadRecords(root);
  const legacy = found.filter((f) => f.kind === "legacy").length;
  const owners = activeRecords(found)
    .filter((f) => f.record.code.files.includes(path))
    .reverse();
  let text: string | null = null;
  try {
    text = readFileSync(join(root, path), "utf8");
  } catch {
    // a deleted file still has records
  }
  if (line === null || !owners.length) {
    const note = owners.length ? null : `No active decision record lists ${path}.`;
    return { path, line, records: owners.map((f) => whyEntry(f, "file", text)), legacy, note };
  }
  const lineText = text?.split("\n")[line - 1] ?? null;
  const commit = await blameCommit(git, root, path, line);
  if (!commit) return { path, line, records: owners.map((f) => whyEntry(f, "file", text)), legacy, note: `git blame could not read line ${line}; these records own the file.` };
  const out: WhyEntry[] = [];
  let undecided = false;
  for (const f of owners) {
    const inRange = await lineInRecord(git, root, f, commit);
    if (inRange === null) undecided = true;
    if (inRange) out.push(whyEntry(f, "line", lineText));
  }
  if (out.length) return { path, line, records: out, legacy, note: null };
  return {
    path,
    line,
    records: owners.map((f) => whyEntry(f, "file", text)),
    legacy,
    note: undecided ? `Some records have no agreed commit, so line ${line} could not be placed; these own the file.` : `No record wrote line ${line}; these records own the file.`,
  };
}

/** `vc why NNNN`: one record, active or not. */
export function whyRecord(root: string, id: string): { record: FoundRecord | null; entry: WhyEntry | null } {
  const r = findRecord(root, id);
  if (!r || r.kind !== "json") return { record: r, entry: null };
  return { record: r, entry: whyEntry(r, "file", null) };
}

/** Plain text for the terminal. */
export function formatWhy(res: WhyResult): string {
  const where = res.path ? `${res.path}${res.line ? `:${res.line}` : ""}` : "";
  const out: string[] = [];
  if (res.records.length) out.push(`${where ? `${where}: ` : ""}${res.records.length} decision record${res.records.length === 1 ? "" : "s"}, newest first.`, "");
  for (const e of res.records) out.push(...formatEntry(e), "");
  if (res.note) out.push(res.note);
  if (res.legacy) out.push(`${res.legacy} legacy record${res.legacy === 1 ? "" : "s"} (Markdown only) not checked.`);
  return out.join("\n").trimEnd() + "\n";
}

export function formatEntry(e: WhyEntry): string[] {
  const out = [`${e.id}  ${e.topic}  ${e.status}${e.supersededBy ? ` by ${e.supersededBy}` : ""}  ${e.date}${e.match === "line" ? "  (wrote this line)" : ""}`];
  out.push(`  Record:      ${e.record}`);
  if (e.picked.length || e.recommended.length) out.push(`  Picked:      ${e.picked.join(", ") || "no option"}`);
  if (e.recommended.length) out.push(`  Recommended: ${e.recommended.join(", ")} (${recommendationNote(e.followed, e.confidence ?? undefined)})`);
  if (e.message) out.push(`  Message:     ${e.message.replace(/\s+/g, " ").slice(0, 300)}`);
  if (e.scores) {
    const totals = Object.entries(e.scores).map(([opt, s]) => `${opt} ${Object.values(s).reduce((a, b) => a + b, 0)}`);
    out.push(`  Scores:      ${totals.join(", ")}`);
  }
  for (const c of e.comments) out.push(`  Comment:     ${c.selector}: ${c.note.replace(/\s+/g, " ")}`);
  if (e.mockup) out.push(`  Mockup:      ${e.mockup}`);
  if (e.supersedes) out.push(`  Supersedes:  ${e.supersedes}`);
  for (const r of e.rows) out.push(`  Row:         ${r.id} ${r.label}${r.selector ? ` (${r.selector})` : ""}`);
  return out;
}
