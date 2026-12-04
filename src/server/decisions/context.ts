import type { SyncHookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import { activeRecords, loadRecords, type JsonRecord } from "./records.js";
import { repoPath } from "./why.js";

// Earlier decisions in Claude's context: a compact index of the repository's active records appended
// to the system prompt at session start, and a one-time note when an edit touches a file one owns.

/** Most index lines; the rest are counted in one closing line. */
export const INDEX_MAX_LINES = 40;
const FILES_PER_LINE = 3;

const shortPick = (r: JsonRecord["record"]) => {
  const p = r.pick;
  if (!p || !p.choices.length) return "mockup agreed as shown";
  return `picked ${p.choices.map((c) => p.labels?.[c] ?? c).join(", ")}`;
};

/** Docs, tests and images say less about where a decision lives than code does: they go last. */
const minor = (f: string) => /^(docs|tests?|scripts)\/|\.(md|png|jpe?g|svg)$|\.test\.|\.e2e\./.test(f);

const fileList = (all: string[]) => {
  const files = [...all.filter((f) => !minor(f)), ...all.filter(minor)];
  return files.length ? files.slice(0, FILES_PER_LINE).map((f) => `\`${f}\``).join(", ") + (files.length > FILES_PER_LINE ? ` +${files.length - FILES_PER_LINE}` : "") : "no files listed";
};

/** One index line: id, topic, files, the pick. */
export const indexLine = (f: JsonRecord) => `- ${f.id} ${f.record.topic}: ${fileList(f.record.code.files)}; ${shortPick(f.record)}`;

/** The system-prompt section for the repository at `root`; empty when it has no active record. */
export function recordsIndex(root: string): string {
  const active = activeRecords(loadRecords(root)).reverse();
  if (!active.length) return "";
  const shown = active.slice(0, INDEX_MAX_LINES);
  const lines = shown.map(indexLine);
  if (active.length > shown.length) lines.push(`- …and ${active.length - shown.length} older active records: \`mcp__vc__why\` on a file names them.`);
  return [
    "",
    "## Decisions already made in this repository",
    "",
    "Active decision records in `docs/decisions`, newest first. Before you change a listed file, keep to its decision or tell the user the change supersedes it; `mcp__vc__why` gives the details.",
    "",
    ...lines,
    "",
  ].join("\n");
}

/** The note an edit gets the first time it touches a file a record owns. */
export function editNote(path: string, owners: JsonRecord[]): string {
  const list = owners.map((f) => `${f.id} (${f.record.topic}: ${shortPick(f.record)})`).join(", ");
  const ids = owners.map((f) => f.id).join(", ");
  return `${path} implements decision ${list}. Keep to it, or tell the user this change supersedes ${ids}. mcp__vc__why({path: "${path}"}) gives the details.`;
}

/**
 * Per session: which owned files Claude was told about. The note comes once per file; the edit is
 * never denied here.
 */
export class DecisionHints {
  private told = new Set<string>();

  constructor(private load: (root: string) => JsonRecord[] = (root) => activeRecords(loadRecords(root))) {}

  /** A new session: every file may be noted again. */
  reset(): void {
    this.told.clear();
  }

  /** PreToolUse output with the note, or `{}`. `target` is the edited file as the tool names it. */
  forEdit(root: string, cwd: string, target: string | null): SyncHookJSONOutput {
    if (!target) return {};
    const rel = repoPath(root, cwd, target);
    if (!rel || this.told.has(rel)) return {};
    let owners: JsonRecord[];
    try {
      owners = this.load(root).filter((f) => f.record.code.files.includes(rel));
    } catch {
      return {};
    }
    if (!owners.length) return {};
    this.told.add(rel);
    return { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: editNote(rel, owners.reverse()) } };
  }
}
