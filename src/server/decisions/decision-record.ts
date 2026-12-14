import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { Contract, ContractStore } from "./contract.js";
import { type PickLine } from "./decisions.js";
import { decisionLog } from "./decision-log.js";
import {
  activeRecords,
  loadRecords,
  padId,
  RECORD_SCHEMA,
  RECORDS_DIR,
  recordFields,
  renderRecordMd,
  setRecordStatus,
  slug,
  topicOf,
  type DecisionRecord,
  type FoundRecord,
  type RecordCompare,
} from "./records.js";
import type { SessionFiles } from "../session/session-files.js";
import { changedSince } from "../util/git.js";
import { writeAtomic } from "../util/write-atomic.js";

export { RECORDS_DIR };

/** The repository's top folder, or `cwd` when it is not a git checkout. */
export function repoRoot(cwd: string, timeoutMs = 2000): Promise<string> {
  return new Promise((resolve) => {
    try {
      execFile("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { timeout: timeoutMs, encoding: "utf8" }, (err, out) => {
        const top = String(out ?? "").trim();
        resolve(!err && top ? top : cwd);
      });
    } catch {
      resolve(cwd);
    }
  });
}

export type RecordInput = {
  id: string;
  contract: Contract;
  /** The last pick sent on the contract's mockup, if there was one. */
  pick: PickLine | null;
  /** The approved compare's log line. */
  approved: Record<string, unknown> | null;
  session: string | null;
  date: Date;
  /** Files the build changed, relative to the repository root. */
  files: string[];
  mockup: DecisionRecord["mockup"];
  supersedes?: string | null;
};

const asStr = (v: unknown) => (typeof v === "string" ? v : null);
const asNums = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);

/** The record's object, which both its JSON and its `.md` are made from. */
export function buildRecord(r: RecordInput): DecisionRecord {
  const { contract: c, pick, approved: ap } = r;
  const themes = (Array.isArray(ap?.themes) ? ap.themes : []).filter((t): t is "light" | "dark" => t === "light" || t === "dark");
  const pairs = (Array.isArray(ap?.pairs) ? ap.pairs : []).flatMap((p: unknown): RecordCompare["pairs"] => {
    const x = p as Record<string, unknown>;
    return typeof x?.width === "number" && (x.theme === "light" || x.theme === "dark") && typeof x.percent === "number" ? [{ width: x.width, theme: x.theme, percent: x.percent }] : [];
  });
  const rawComments = (pick as { comments?: unknown } | null)?.comments;
  const comments = (Array.isArray(rawComments) ? rawComments : []).flatMap((x: unknown) => {
    const o = x as Record<string, unknown>;
    return typeof o?.selector === "string" && typeof o.note === "string" && o.note.trim() ? [{ selector: o.selector, note: o.note }] : [];
  });
  return {
    schema: RECORD_SCHEMA,
    id: r.id,
    topic: c.topic ?? topicOf(c.screen),
    status: "active",
    ...(r.supersedes ? { supersedes: r.supersedes } : {}),
    date: r.date.toISOString().slice(0, 10),
    session: r.session,
    mockup: r.mockup,
    pick: pick
      ? {
          choices: pick.choices ?? [],
          ...(pick.labels ? { labels: pick.labels } : {}),
          ...(pick.recommended?.length ? { recommended: pick.recommended, followedRecommendation: pick.followedRecommendation ?? null } : {}),
          ...(pick.message?.trim() ? { message: pick.message.trim() } : {}),
          ...(comments.length ? { comments } : {}),
          fields: recordFields(pick as Record<string, unknown>),
        }
      : null,
    rows: c.rows.map((row) => ({
      id: row.id,
      region: row.region,
      label: row.label,
      look: row.look,
      content: row.content,
      lines: row.lines,
      replaces: row.replaces,
      ...(row.selector ? { selector: row.selector } : {}),
    })),
    compare: ap
      ? { path: asStr(ap.path), widths: asNums(ap.widths), themes, pairs, screen: asStr(ap.compare) ?? "" }
      : null,
    code: { agreedHead: c.agreedHead ?? null, approvedHead: asStr(ap?.head), files: r.files },
  };
}

/** Next free record number in `dir`: one past the highest `NNNN-` file name. */
export function nextNumber(dir: string): number {
  let max = 0;
  try {
    for (const n of readdirSync(dir)) {
      const m = /^(\d{4})-/.exec(n);
      if (m) max = Math.max(max, Number(m[1]));
    }
  } catch {
    // no folder yet
  }
  return max + 1;
}

/** Largest mockup copy (its HTML and the `files/` it uses) kept beside a record. */
export const MOCKUP_MAX_BYTES = 2 * 1024 * 1024;

/** The `files/<name>` a screen uses. */
export function mockupFiles(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/files\/([A-Za-z0-9][A-Za-z0-9_.-]{0,150})/g)) if (!m[1]!.includes("..")) out.add(m[1]!);
  return [...out];
}

/**
 * Copies the mockup to `<dir>/<base>/mockup.html` with the `files/` it uses. Over `MOCKUP_MAX_BYTES`
 * nothing is copied and the reason comes back instead.
 */
export function copyMockup(dir: string, base: string, src: { html: string; dir: string } | null): { path: string | null; omitted?: string } {
  if (!src) return { path: null, omitted: "the mockup was not found in this session" };
  const files = mockupFiles(src.html).filter((f) => existsSync(join(src.dir, f)) && statSync(join(src.dir, f)).isFile());
  const size = Buffer.byteLength(src.html) + files.reduce((n, f) => n + statSync(join(src.dir, f)).size, 0);
  if (size > MOCKUP_MAX_BYTES) return { path: null, omitted: `it and its files are ${Math.ceil(size / 1024)} KB, over the ${MOCKUP_MAX_BYTES / 1024 / 1024} MB cap` };
  const out = join(dir, base);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "mockup.html"), src.html);
  if (files.length) mkdirSync(join(out, "files"), { recursive: true });
  for (const f of files) copyFileSync(join(src.dir, f), join(out, "files", f));
  return { path: `${base}/mockup.html` };
}

/** Another file or folder in `dir` that already uses number `id`, besides `own`. */
function numberTaken(dir: string, id: string, own: string): boolean {
  return readdirSync(dir).some((n) => n !== own && n.startsWith(`${id}-`));
}

/**
 * Takes the next free number in `<root>/docs/decisions` by creating `NNNN-<slug>.md` (never over an
 * existing file), then writes the record's JSON, `.md` and mockup copy under that number.
 * `wx` guards one file name only, so after the create the folder is read again: when another save took
 * the same number under another slug, this one gives it up and tries the next (both may give it up;
 * neither keeps a number the other holds). When writing fails, the files of this number are removed,
 * so no empty record is left behind. Returns the `.md` path relative to `root`.
 */
export function writeRecordFiles(root: string, screen: string, make: (id: string, base: string) => { record: DecisionRecord }): string {
  const dir = join(root, RECORDS_DIR);
  mkdirSync(dir, { recursive: true });
  const s = slug(screen.replace(/\.html$/, ""));
  for (let n = nextNumber(dir), tries = 0; tries < 20; n = Math.max(n + 1, nextNumber(dir)), tries++) {
    const id = padId(n);
    const base = `${id}-${s}`;
    const mdPath = join(dir, `${base}.md`);
    try {
      writeFileSync(mdPath, "", { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      continue;
    }
    if (numberTaken(dir, id, `${base}.md`)) {
      rmSync(mdPath, { force: true });
      continue;
    }
    const jsonPath = join(dir, `${base}.json`);
    try {
      const { record } = make(id, base);
      writeFileSync(jsonPath, JSON.stringify(record, null, 2) + "\n");
      writeFileSync(mdPath, renderRecordMd(record, `${base}.json`));
    } catch (e) {
      rmSync(mdPath, { force: true });
      rmSync(jsonPath, { force: true });
      rmSync(join(dir, base), { recursive: true, force: true });
      throw e;
    }
    return relative(root, mdPath);
  }
  throw new Error(`Could not find a free record number in ${dir}`);
}

/** Files the build changed: git's diff since the agreed commit, plus the files Claude's edit tools wrote. */
export async function buildFiles(root: string, c: Contract, changed: (root: string, base: string) => Promise<string[] | null> = changedSince): Promise<string[]> {
  const out = new Set<string>();
  if (c.agreedHead) for (const f of (await changed(root, c.agreedHead)) ?? []) out.add(f);
  for (const abs of c.edited ?? []) {
    const rel = relative(root, abs);
    if (rel && !rel.startsWith("..") && !isAbsolute(rel)) out.add(rel.split(sep).join("/"));
  }
  const records = RECORDS_DIR.split(sep).join("/") + "/";
  return [...out].filter((f) => !f.startsWith(records)).sort();
}

/** Repositories the user allowed records in, kept beside the artifact root's other vc state. */
export function allowedRecordRoots(statePath: string): Set<string> {
  try {
    const v = JSON.parse(readFileSync(statePath, "utf8")) as { allowed?: unknown };
    return new Set(Array.isArray(v.allowed) ? v.allowed.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveAllowedRecordRoots(statePath: string, roots: Set<string>): void {
  writeAtomic(statePath, JSON.stringify({ allowed: [...roots] }, null, 2) + "\n", 0o600);
}

export type SaveDeps = {
  contracts: ContractStore;
  files: SessionFiles;
  /** The session folder; records go to its repository's top folder. */
  cwd: string;
  /** Asks the user once per repository; true when they allow it. */
  confirm: (tool: string, detail: string) => Promise<boolean>;
  /** The mockup's HTML and the folder its `files/` are in; null when it is not on disk. */
  mockup?: (screen: string) => { html: string; dir: string } | null;
  repoRoot?: (cwd: string) => Promise<string>;
  /** Files changed since a commit (git diff); tests pass their own. */
  changed?: (root: string, base: string) => Promise<string[] | null>;
  now?: () => Date;
};

export const CONFIRM_TOOL = "Save decision records to the repository";
export const SUPERSEDE_TOOL = "Mark an earlier decision record superseded";

/**
 * The record a new save of `c` would supersede: the one Claude named (`supersedes`), else the newest
 * active JSON record with the same topic. Throws when the named one is missing or no longer active.
 */
export function supersedeTarget(root: string, c: Pick<Contract, "screen" | "topic" | "supersedes">): FoundRecord | null {
  const found = loadRecords(root);
  if (c.supersedes) {
    const r = found.find((f) => f.id === c.supersedes);
    if (!r) throw new Error(`Decision record ${c.supersedes} does not exist in ${RECORDS_DIR}.`);
    if (r.kind === "invalid") throw new Error(`Decision record ${r.id} is not valid (${r.error}).`);
    if (r.kind === "json" && r.record.status !== "active") throw new Error(`Decision record ${r.id} is already ${r.record.status}${r.record.supersededBy ? ` by ${r.record.supersededBy}` : ""}.`);
    return r;
  }
  const topic = c.topic ?? topicOf(c.screen);
  return activeRecords(found).filter((r) => r.record.topic === topic).pop() ?? null;
}

const describeRecord = (r: FoundRecord) => (r.kind === "json" ? `${r.id} (${r.record.topic}, ${r.record.mockup.screen})` : `${r.id} (${r.slug})`);

/**
 * "Save to repo" on an approved contract: writes `docs/decisions/NNNN-<mockup>.json` and `.md`, and the
 * mockup copy, in the session's repository, and marks the contract recorded. The first save in a
 * repository asks the user to allow the folder; the answer is kept beside vc's other state. Nothing is committed.
 */
export async function saveDecision(d: SaveDeps, screen: string): Promise<string> {
  const c = d.contracts.get(screen);
  if (!c) throw new Error(`There is no build contract for ${screen}.`);
  if (c.state !== "approved") throw new Error(`The build for ${screen} is not approved yet; approve the Compare first.`);
  if (c.recorded) return c.recorded;
  const root = await (d.repoRoot ?? repoRoot)(d.cwd);
  const statePath = join(dirname(d.files.dir), "decision-records.json");
  const allowed = allowedRecordRoots(statePath);
  if (!allowed.has(root)) {
    if (!(await d.confirm(CONFIRM_TOOL, join(root, RECORDS_DIR)))) throw new Error("Not saved: the decision folder was not allowed.");
    allowed.add(root);
    saveAllowedRecordRoots(statePath, allowed);
  }
  // One card per save, before anything is written: may this save mark the earlier record superseded?
  const target = supersedeTarget(root, c);
  const supersede = target && (await d.confirm(SUPERSEDE_TOOL, `${describeRecord(target)} becomes superseded by the record this save writes.`)) ? target : null;
  const lines = decisionLog(d.files).lines("run");
  const pick = ([...lines].reverse().find((l) => !("type" in l) && l.screen === screen) as PickLine | undefined) ?? null;
  const approved = [...lines].reverse().find((l) => l.type === "compare-approved" && l.screen === screen) ?? null;
  const date = (d.now ?? (() => new Date()))();
  const files = await buildFiles(root, c, d.changed);
  const session = c.session ?? d.files.session ?? null;
  const dir = join(root, RECORDS_DIR);
  let newId = "";
  const path = writeRecordFiles(root, screen, (id, base) => {
    newId = id;
    const mockup = { screen, contractVersion: c.version, ...copyMockup(dir, base, d.mockup?.(screen) ?? null) };
    return { record: buildRecord({ id, contract: c, pick, approved, session, date, files, mockup, supersedes: supersede?.id ?? null }) };
  });
  if (supersede) setRecordStatus(root, supersede, { status: "superseded", supersededBy: newId });
  // The contract may have moved on while the card was open: mark what is there now.
  const now = d.contracts.get(screen) ?? c;
  d.contracts.save({ ...now, recorded: path });
  return path;
}
