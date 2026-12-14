import { readResultsLog, renderDecisions } from "../decisions/decisions.js";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { repoRoot } from "../decisions/decision-record.js";
import { findRecord, loadRecords, setRecordStatus } from "../decisions/records.js";
import { summarize } from "../session/records-view.js";
import { formatEntry, formatWhy, parseWhyTarget, repoPath, why, whyRecord, type WhyResult } from "../decisions/why.js";
import { appSessionDirs } from "../session/session-store.js";
import { readLastSession } from "../session/last-session.js";
import { findDecisionLines, lineage, parents } from "../session/session-history.js";

type LogLine = Record<string, unknown>;

const when = (l: LogLine) => (typeof l.timestamp === "number" ? l.timestamp : 0);
const iso = (t: number) => (t ? new Date(t).toISOString() : "unknown time");

/**
 * `vc decisions`: the log of the repo's last vc session (from `last-session.json`), with the picks of
 * every session it continues, as `decisions.md` shows them.
 */
export function latestDecisions(root: string): string {
  const last = readLastSession(root);
  if (!last) throw new Error("No vc session for this repository yet. Run vc to start one.");
  const chain = lineage([root], last.sessionId);
  // No folder is skipped: every run's lines are read from disk.
  const lines = findDecisionLines([root], new Set(chain), "\0");
  const continues = chain.length > 1 ? ` It continues ${chain.slice(1).map((id) => `\`${id}\``).join(", ")}.` : "";
  return renderDecisions(lines, { intro: `Session \`${last.sessionId}\` in \`${last.cwd}\`, last run ${iso(last.at)}.${continues}` });
}

/** `vc decisions --all`: every vc session of the repo, oldest first; each with only its own picks. */
export function allDecisions(root: string): string {
  const groups = new Map<string, LogLine[]>();
  for (const dir of appSessionDirs([root])) {
    for (const l of readResultsLog(dir)) {
      const id = typeof l.session === "string" ? l.session : "";
      groups.set(id, [...(groups.get(id) ?? []), l]);
    }
  }
  const parent = parents([root]);
  const first = (ls: LogLine[]) => Math.min(...ls.map(when));
  const sorted = [...groups].map(([id, ls]) => [id, [...ls].sort((a, b) => when(a) - when(b))] as const).sort((a, b) => first(a[1]) - first(b[1]));
  const out = ["# Decisions", "", "Every vc session of this repository, oldest first.", ""];
  if (!sorted.length) out.push("Nothing sent yet.", "");
  for (const [id, ls] of sorted) {
    out.push(id ? `## Session \`${id}\`` : "## Unknown session", "");
    const from = parent.get(id);
    out.push(`First entry ${iso(first(ls))}.${from ? ` Continues \`${from}\`.` : ""}`, "");
    out.push(renderDecisions(ls, { level: 3, intro: null }).trimEnd(), "");
  }
  return out.join("\n");
}

/**
 * `vc decisions revoke NNNN --reason "…"`: the record's JSON gets `status: revoked` and the reason, its
 * `.md` only its status line. Returns the line to print.
 */
export function revokeRecord(root: string, id: string, reason: string, date = new Date()): string {
  const r = findRecord(root, id);
  if (!r) throw new Error(`There is no decision record ${id} in ${root}/docs/decisions.`);
  if (r.kind === "json" && r.record.status !== "active") throw new Error(`Decision record ${r.id} is already ${r.record.status}.`);
  setRecordStatus(root, r, { status: "revoked", revoked: { reason, date: date.toISOString().slice(0, 10) } });
  return `Revoked decision record ${r.id}${r.kind === "legacy" ? " (legacy: only its .md status line changed)" : ""}. Commit docs/decisions with the change that replaces it.\n`;
}

/**
 * `vc why <path[:line] | NNNN>`: the records behind a file or a line, or one record by number. A bare
 * number that is also a file name in the folder is read as the file.
 */
export async function runWhy(cwd: string, target: string): Promise<WhyResult & { text: string }> {
  const root = await repoRoot(cwd);
  if (/^\d{1,4}$/.test(target) && !existsSync(resolve(cwd, target))) {
    const { record, entry } = whyRecord(root, target);
    if (!record) throw new Error(`There is no decision record ${target.padStart(4, "0")} in ${root}/docs/decisions.`);
    if (record.kind === "invalid") throw new Error(`Decision record ${record.id} is not valid: ${record.error}`);
    if (!entry) return { path: null, line: null, records: [], legacy: 1, note: `${record.id} is a legacy record (Markdown only): docs/decisions/${record.md}`, text: `${record.id} is a legacy record (Markdown only): docs/decisions/${record.md}\n` };
    return { path: null, line: null, records: [entry], legacy: 0, note: null, text: formatEntry(entry).join("\n") + "\n" };
  }
  const { path, line } = parseWhyTarget(target);
  const rel = repoPath(root, cwd, path);
  if (!rel) throw new Error(`${path} is not inside the repository at ${root}.`);
  const res = await why(root, rel, line);
  return { ...res, text: formatWhy(res) };
}

/** `vc decisions --records`: the decision records in `<root>/docs/decisions`, newest first. */
export function listRecords(root: string): string {
  const all = loadRecords(root).map(summarize).reverse();
  if (!all.length) return `No decision records in ${root}/docs/decisions yet. Save to repo on an approved build writes one.\n`;
  const out = [`Decision records in ${root}/docs/decisions, newest first:`, ""];
  for (const r of all) {
    const status =
      r.status === "superseded" ? `superseded by ${r.supersededBy}` : r.status === "revoked" ? `revoked: ${r.revoked}` : r.status === "legacy" ? "legacy, not checked" : r.status === "invalid" ? `invalid: ${r.error}` : "active";
    out.push(`${r.id}  ${r.topic ?? r.title}  ${status}${r.date ? `  ${r.date}` : ""}`);
    if (r.pick) out.push(`      picked ${r.pick}${r.supersedes ? `; supersedes ${r.supersedes}` : ""}`);
    else if (r.supersedes) out.push(`      supersedes ${r.supersedes}`);
    if (r.files.length) out.push(`      ${r.files.slice(0, 5).join(", ")}${r.files.length > 5 ? ` +${r.files.length - 5}` : ""}`);
  }
  return out.join("\n") + "\n";
}
