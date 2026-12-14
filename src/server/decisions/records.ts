import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { writeAtomic } from "../util/write-atomic.js";
import { logParts, recommendationNote, RESULT_FIELDS, type ResultFieldValues } from "../../shared/result-fields.js";
import { versionOf } from "../../shared/screen-versions.js";

// A decision record is two files with one number and one slug in `docs/decisions/`: `NNNN-<slug>.json`,
// which tools read, and `NNNN-<slug>.md`, which people read. Both are made from the same object
// (`DecisionRecord`), so they never disagree. The mockup the build was approved against is copied to
// `NNNN-<slug>/mockup.html` with the `files/` it uses. A `.md` with no `.json` beside it is a record
// written before records had JSON: it is listed as legacy and never checked.

/** Where records go, relative to the repository root. */
export const RECORDS_DIR = join("docs", "decisions");

export const RECORD_SCHEMA = 1;

export type RecordStatus = "active" | "superseded" | "revoked";

export type RecordRow = {
  id: string;
  region: string;
  label: string;
  look: string;
  content: string;
  lines: number;
  replaces: string;
  selector?: string;
};

export type RecordPick = {
  choices: string[];
  labels?: Record<string, string>;
  recommended?: string[];
  followedRecommendation?: boolean | null;
  message?: string;
  comments?: { selector: string; note: string }[];
  /** The optional result fields of the pick (`shared/result-fields.ts`), those a record keeps. */
  fields: ResultFieldValues;
};

export type RecordCompare = {
  /** The page's path on the app, without origin: `vc check --url` puts its own origin in front. */
  path: string | null;
  widths: number[];
  themes: ("light" | "dark")[];
  /** Pixel match per width and theme when the build was approved. */
  pairs: { width: number; theme: "light" | "dark"; percent: number }[];
  /** The compare screen the user approved on. */
  screen: string;
};

export type DecisionRecord = {
  schema: typeof RECORD_SCHEMA;
  /** Four digits, the file names' number. */
  id: string;
  topic: string;
  status: RecordStatus;
  supersedes?: string;
  supersededBy?: string;
  revoked?: { reason: string; date: string };
  /** YYYY-MM-DD. */
  date: string;
  session: string | null;
  mockup: {
    screen: string;
    contractVersion: number;
    /** The copy beside the record, relative to `docs/decisions/`; null when it was left out. */
    path: string | null;
    /** Why there is no copy. */
    omitted?: string;
  };
  pick: RecordPick | null;
  rows: RecordRow[];
  compare: RecordCompare | null;
  code: {
    /** HEAD when the contract was agreed. */
    agreedHead: string | null;
    /** HEAD when the build was approved. */
    approvedHead: string | null;
    /** Files the build changed, relative to the repository root. */
    files: string[];
  };
};

/** A record found on disk: a JSON one, or a legacy `.md` with no JSON. */
export type FoundRecord =
  | { kind: "json"; id: string; slug: string; md: string | null; json: string; record: DecisionRecord }
  | { kind: "legacy"; id: string; slug: string; md: string; title: string }
  | { kind: "invalid"; id: string; slug: string; md: string | null; json: string; error: string };

export const padId = (n: number | string) => String(n).padStart(4, "0");

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "decision";

/** A mockup's topic: its file stem without `-vN` (`layout-v3.html` → `layout`). */
export const topicOf = (screen: string) => versionOf(screen).stem;

/** The fields of a pick a record keeps: every registered field the record shows, drawings without strokes or local crops. */
export function recordFields(v: Partial<Record<string, unknown>>): ResultFieldValues {
  const out: Record<string, unknown> = {};
  for (const f of RESULT_FIELDS) {
    const x = v[f.name];
    if (x === undefined || x === null || ("inRecord" in f && f.inRecord === false)) continue;
    if (f.name === "drawings" && Array.isArray(x)) {
      out[f.name] = (x as Record<string, unknown>[]).map(({ strokes: _s, image: _i, ...d }) => d);
    } else out[f.name] = x;
  }
  return out as ResultFieldValues;
}

/** Markdown table cell: one line, pipes escaped. */
const cell = (s: string | number) => String(s).replace(/\s+/g, " ").replace(/\|/g, "\\|").trim() || "–";
const named = (v: string, labels?: Record<string, string>) => (labels?.[v] && labels[v] !== v ? `${labels[v]} (\`${v}\`)` : `\`${v}\``);
const short = (sha: string | null) => (sha ? `\`${sha.slice(0, 12)}\`` : "not recorded");

/** The `.md` status line; `setStatus` rewrites only this line of an existing record. */
export function statusLine(r: Pick<DecisionRecord, "status" | "supersededBy" | "revoked">): string {
  if (r.status === "superseded") return `- **Status:** Superseded${r.supersededBy ? ` by ${r.supersededBy}` : ""}`;
  if (r.status === "revoked") return `- **Status:** Revoked${r.revoked ? ` on ${r.revoked.date}: ${r.revoked.reason.replace(/\s+/g, " ").trim()}` : ""}`;
  return "- **Status:** Approved";
}

const STATUS_LINE = /^- \*\*Status:\*\* .*$/m;

/** A short, ADR-style record of one approved build, from the same object as its JSON. */
export function renderRecordMd(r: DecisionRecord, jsonName: string): string {
  const out = [`# ${r.id}. ${r.mockup.screen.replace(/\.html$/, "")}`, ""];
  out.push(statusLine(r));
  out.push(`- **Date:** ${r.date}`);
  out.push(`- **Topic:** \`${r.topic}\``);
  if (r.supersedes) out.push(`- **Supersedes:** ${r.supersedes}`);
  out.push(`- **Mockup:** \`${r.mockup.screen}\` (contract version ${r.mockup.contractVersion})${r.mockup.path ? `, copied to \`${r.mockup.path}\`` : r.mockup.omitted ? ` (not copied: ${r.mockup.omitted})` : ""}`);
  out.push(`- **Agreed at:** ${short(r.code.agreedHead)}`);
  out.push(`- **Build approved at:** ${short(r.code.approvedHead)}`);
  if (r.session) out.push(`- **Claude Code session:** \`${r.session}\``);
  out.push(`- **Machine-readable:** \`${jsonName}\``);
  out.push("", "## Decision", "");
  const pick = r.pick;
  const extra = pick ? logParts({ ...pick.fields, labels: pick.labels }, { record: true }) : { items: [], tables: [] };
  if (pick && (pick.choices.length || pick.recommended?.length || extra.items.length)) {
    out.push(`- **Picked:** ${pick.choices.length ? pick.choices.map((v) => named(v, pick.labels)).join(", ") : "no option"}`);
    out.push(...extra.items);
    if (pick.recommended?.length) out.push(`- **Recommended:** ${pick.recommended.map((v) => named(v, pick.labels)).join(", ")} (${recommendationNote(pick.followedRecommendation, pick.fields.confidence)})`);
  } else out.push(`The mockup \`${r.mockup.screen}\` was agreed as shown.`);
  const message = (pick?.message ?? "").trim();
  if (message) out.push("", ...message.split("\n").map((l) => `> ${l}`.trimEnd()));
  if (pick?.comments?.length) {
    out.push("", "### Comments", "");
    for (const c of pick.comments) out.push(`- \`${c.selector}\`: ${c.note.replace(/\s+/g, " ").trim()}`);
  }
  for (const t of extra.tables) out.push("", `### ${t.heading}`, "", ...t.lines);
  out.push("", "## What was built", "", "| Region | Label | Look | Content | Lines | Replaces | Selector |", "| --- | --- | --- | --- | --- | --- | --- |");
  for (const row of r.rows) out.push(`| ${cell(row.region)} | ${cell(row.label)} | ${cell(row.look)} | ${cell(row.content)} | ${cell(row.lines)} | ${cell(row.replaces)} | ${row.selector ? `\`${cell(row.selector)}\`` : "–"} |`);
  if (r.compare) {
    const c = r.compare;
    out.push("", "## Compare", "");
    out.push(`- **Page:** ${c.path ? `\`${c.path}\`` : "not recorded"}`);
    if (c.pairs.length) out.push(`- **Match when approved:** ${c.pairs.map((p) => `${p.width} px ${p.theme} ${p.percent}%`).join(", ")}`);
  }
  if (r.code.files.length) {
    out.push("", "## Files", "");
    for (const f of r.code.files) out.push(`- \`${f}\``);
  }
  out.push("", "_Written by Visual Companion when the build was approved against the mockup. `vc check` reads the JSON beside it._", "");
  return out.join("\n");
}

// --- validation --------------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const ID = /^\d{4}$/;
/** The only `mockup.path` vc writes (`copyMockup`): `NNNN-<slug>/mockup.html`. */
const MOCKUP_PATH = /^\d{4}-[a-z0-9][a-z0-9-]*\/mockup\.html$/;
/** The only `compare.path` vc writes: a URL's path, query and hash, so one leading `/` and no backslash. */
const PAGE_PATH = /^\/(?![/\\])[^\\]*$/;

/** Checks a parsed record; returns the problems, empty when it is valid. */
export function validateRecord(v: unknown): string[] {
  const errs: string[] = [];
  if (!isObj(v)) return ["not a JSON object"];
  if (v.schema !== RECORD_SCHEMA) errs.push(`schema must be ${RECORD_SCHEMA}`);
  if (!isStr(v.id) || !ID.test(v.id)) errs.push("id must be four digits");
  if (!isStr(v.topic) || !v.topic) errs.push("topic must be a non-empty string");
  if (!["active", "superseded", "revoked"].includes(v.status as string)) errs.push("status must be active, superseded or revoked");
  for (const k of ["supersedes", "supersededBy"] as const) if (v[k] !== undefined && (!isStr(v[k]) || !ID.test(v[k] as string))) errs.push(`${k} must be four digits`);
  if (v.status === "superseded" && !v.supersededBy) errs.push("a superseded record needs supersededBy");
  if (v.status === "revoked" && !(isObj(v.revoked) && isStr(v.revoked.reason))) errs.push("a revoked record needs revoked.reason");
  if (!isStr(v.date)) errs.push("date must be a string");
  if (!isObj(v.mockup) || !isStr(v.mockup.screen) || !(v.mockup.path === null || (isStr(v.mockup.path) && MOCKUP_PATH.test(v.mockup.path)))) errs.push("mockup must have screen and a NNNN-<slug>/mockup.html path");
  if (!Array.isArray(v.rows) || v.rows.some((r) => !isObj(r) || !isStr(r.id) || !isStr(r.label) || (r.selector !== undefined && !isStr(r.selector)))) errs.push("rows must be a list of contract rows");
  if (v.compare !== null) {
    const c = v.compare;
    if (!isObj(c) || !Array.isArray(c.widths) || !Array.isArray(c.themes) || !Array.isArray(c.pairs) || !(c.path === null || (isStr(c.path) && PAGE_PATH.test(c.path)))) errs.push("compare must have a /-rooted page path, widths, themes and pairs");
  }
  if (!isObj(v.code) || !Array.isArray(v.code.files) || v.code.files.some((f) => !isStr(f))) errs.push("code.files must be a list of paths");
  return errs;
}

// --- reading -----------------------------------------------------------------------------------

const NAME = /^(\d{4})-(.+)\.(md|json)$/;

/** Every record in `<root>/docs/decisions`, by number, oldest first. */
export function loadRecords(root: string): FoundRecord[] {
  const dir = join(root, RECORDS_DIR);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const byKey = new Map<string, { id: string; slug: string; md?: string; json?: string }>();
  for (const n of names) {
    const m = NAME.exec(n);
    if (!m) continue;
    const key = `${m[1]}-${m[2]}`;
    const e = byKey.get(key) ?? { id: m[1]!, slug: m[2]! };
    if (m[3] === "md") e.md = n;
    else e.json = n;
    byKey.set(key, e);
  }
  const out: FoundRecord[] = [];
  for (const e of [...byKey.values()].sort((a, b) => a.id.localeCompare(b.id) || a.slug.localeCompare(b.slug))) {
    if (!e.json) {
      const text = readFileSync(join(dir, e.md!), "utf8");
      const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? e.md!;
      out.push({ kind: "legacy", id: e.id, slug: e.slug, md: e.md!, title });
      continue;
    }
    const md = e.md ?? null;
    try {
      const v = JSON.parse(readFileSync(join(dir, e.json), "utf8")) as unknown;
      const errs = validateRecord(v);
      if (errs.length) out.push({ kind: "invalid", id: e.id, slug: e.slug, md, json: e.json, error: errs.join("; ") });
      else if ((v as DecisionRecord).id !== e.id) out.push({ kind: "invalid", id: e.id, slug: e.slug, md, json: e.json, error: `id ${(v as DecisionRecord).id} does not match the file name` });
      else out.push({ kind: "json", id: e.id, slug: e.slug, md, json: e.json, record: v as DecisionRecord });
    } catch (err) {
      out.push({ kind: "invalid", id: e.id, slug: e.slug, md, json: e.json, error: `not valid JSON: ${(err as Error).message}` });
    }
  }
  return out;
}

/**
 * A path from a record (relative to `docs/decisions`) as an absolute path, or null when it would leave
 * that folder. Records arrive with any clone, so every read of one goes through here.
 */
export function inRecordsDir(root: string, rel: string): string | null {
  const dir = resolve(root, RECORDS_DIR);
  const abs = resolve(dir, rel);
  return abs.startsWith(dir + sep) ? abs : null;
}

export type JsonRecord = Extract<FoundRecord, { kind: "json" }>;

export const jsonRecords = (found: FoundRecord[]): JsonRecord[] => found.filter((f): f is JsonRecord => f.kind === "json");
export const activeRecords = (found: FoundRecord[]): JsonRecord[] => jsonRecords(found).filter((f) => f.record.status === "active");

/** The record of that number, JSON or legacy; null when there is none. */
export function findRecord(root: string, id: string): FoundRecord | null {
  const want = padId(id.replace(/^0+(?=\d)/, ""));
  return loadRecords(root).find((r) => r.id === want) ?? null;
}

// --- rewriting ---------------------------------------------------------------------------------

/**
 * Changes a record's status in place: the JSON gets the new status fields, the `.md` only its status
 * line (and, for a legacy record, only that line too). Nothing else in either file changes.
 */
export function setRecordStatus(root: string, found: FoundRecord, change: Pick<DecisionRecord, "status" | "supersededBy" | "revoked">): void {
  const dir = join(root, RECORDS_DIR);
  if (found.kind === "invalid") throw new Error(`Record ${found.id} is not valid (${found.error}); fix it by hand.`);
  if (found.kind === "json") {
    const { supersededBy: _b, revoked: _r, schema: _s, id: _i, topic: _t, status: _st, supersedes: _sp, ...rest } = found.record;
    const r = found.record;
    // Keys keep their order: the status fields sit after `status`, everything else stays where it was.
    const next: DecisionRecord = {
      schema: r.schema,
      id: r.id,
      topic: r.topic,
      status: change.status,
      ...(r.supersedes ? { supersedes: r.supersedes } : {}),
      ...(change.supersededBy ? { supersededBy: change.supersededBy } : {}),
      ...(change.revoked ? { revoked: change.revoked } : {}),
      ...rest,
    };
    writeAtomic(join(dir, found.json), JSON.stringify(next, null, 2) + "\n");
  }
  const md = found.md;
  if (md && existsSync(join(dir, md))) {
    const text = readFileSync(join(dir, md), "utf8");
    const line = statusLine(change);
    writeAtomic(join(dir, md), STATUS_LINE.test(text) ? text.replace(STATUS_LINE, line) : text.replace(/^(# .*\n)/, `$1\n${line}\n`));
  }
}
