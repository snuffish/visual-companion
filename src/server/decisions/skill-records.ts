import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isArtifactRoot } from "../util/artifact-base.js";
import type { SessionFiles } from "../session/session-files.js";
import { readResultsLog, writeDecisions } from "./decisions.js";
import { isRecordLine, latestRecords, SKILL_RECORD, SKILL_RECORD_NAME, SKILL_RECORD_MAX_BYTES, skillRecordFile, type SkillRecordLine } from "./skill-record-lines.js";

export { latestRecords, SKILL_RECORD, SKILL_RECORD_MAX_BYTES, SKILL_RECORD_NAME, skillRecordFile, type SkillRecordLine };

type LogLine = Record<string, unknown>;

function checkNames(skill: unknown, slug: unknown): { skill: string; slug: string } {
  if (typeof skill !== "string" || !SKILL_RECORD_NAME.test(skill)) throw new Error(`skill must be 1 to 40 of a-z, 0-9 and -, got ${JSON.stringify(skill)}`);
  if (typeof slug !== "string" || !SKILL_RECORD_NAME.test(slug)) throw new Error(`slug must be 1 to 40 of a-z, 0-9 and -, got ${JSON.stringify(slug)}`);
  return { skill, slug };
}

/**
 * The record lines a session may read: those of the runs it continues (`files.inherited`, already
 * filtered to its lineage) and this run's own lines of the same sessions, oldest first.
 */
function linesOf(files: SessionFiles): (LogLine & SkillRecordLine)[] {
  const chain = new Set<unknown>([files.session, ...files.inherited.map((l) => l.session)]);
  const own = readResultsLog(files.dir).filter((l) => l.session === undefined || chain.has(l.session));
  return [...files.inherited, ...own].filter(isRecordLine);
}

/**
 * A record line's path, if it names `<skill>-<slug>.md` directly in an app-session folder
 * (`<root>/.visual-companion/<id>/`) of an artifact root: one of `roots`, or any root vc keeps
 * (`isArtifactRoot`), since a continued run may be in another repo's. Null otherwise.
 */
export function recordPath(l: SkillRecordLine, roots: string[]): string | null {
  if (!SKILL_RECORD_NAME.test(l.skill) || !SKILL_RECORD_NAME.test(l.slug)) return null;
  const path = resolve(l.path);
  const vc = dirname(dirname(path));
  const ok = basename(path) === skillRecordFile(l.skill, l.slug) && basename(vc) === ".visual-companion" && isArtifactRoot(dirname(vc), roots);
  return ok ? path : null;
}

/** The record's Markdown, or null when the file is gone or the line is not a record's (see `recordPath`). */
export function readRecordFile(l: SkillRecordLine, roots: string[]): string | null {
  const path = recordPath(l, roots);
  if (!path) return null;
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * `save_skill_record`: writes `<skill>-<slug>.md` beside `decisions.md` (an earlier one is replaced),
 * appends a `skill-record` line to `results.jsonl`, and rewrites `decisions.md` with it.
 */
export function saveSkillRecord(files: SessionFiles, input: { skill: unknown; slug: unknown; markdown: unknown }, head: string | null = null, now = Date.now()) {
  const { skill, slug } = checkNames(input.skill, input.slug);
  if (typeof input.markdown !== "string" || !input.markdown.trim()) throw new Error("markdown must be the record's text");
  const bytes = Buffer.byteLength(input.markdown, "utf8");
  if (bytes > SKILL_RECORD_MAX_BYTES) throw new Error(`markdown is ${bytes} bytes; a record holds at most ${SKILL_RECORD_MAX_BYTES}`);
  const file = skillRecordFile(skill, slug);
  const path = join(files.dir, file);
  const replaced = latestRecords(readResultsLog(files.dir)).some((l) => l.skill === skill && l.slug === slug);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, input.markdown.endsWith("\n") ? input.markdown : input.markdown + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
  files.appendLog({ type: SKILL_RECORD, skill, slug, path, head, timestamp: now });
  writeDecisions(files.dir, files.inherited);
  return { status: replaced ? "replaced" : "saved", file, path };
}

/** `read_skill_record`: the latest record for that skill and slug in this session or one it continues. */
export function readSkillRecord(files: SessionFiles, input: { skill: unknown; slug: unknown }) {
  const { skill, slug } = checkNames(input.skill, input.slug);
  const line = latestRecords(linesOf(files)).find((l) => l.skill === skill && l.slug === slug);
  const markdown = line ? readRecordFile(line, [files.root]) : null;
  if (!line || markdown === null) return { found: false as const, skill, slug };
  return { found: true as const, skill, slug, file: basename(line.path), saved: new Date(line.timestamp).toISOString(), head: line.head, markdown };
}

/** Every record this session or one it continues holds, latest per skill and slug, with its Markdown. */
export function sessionRecords(files: SessionFiles): (SkillRecordLine & { markdown: string })[] {
  return latestRecords(linesOf(files)).flatMap((l) => {
    const markdown = readRecordFile(l, [files.root]);
    return markdown === null ? [] : [{ ...l, markdown }];
  });
}
