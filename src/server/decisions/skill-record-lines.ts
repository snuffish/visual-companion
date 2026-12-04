/** `skill-record` lines of `results.jsonl`: shared by `decisions.md`, the export and the record tools. */

type LogLine = Record<string, unknown>;

/** The `results.jsonl` line `save_skill_record` appends. */
export const SKILL_RECORD = "skill-record";
/** A skill's or a slug's name: what goes into `<skill>-<slug>.md`, never a path. */
export const SKILL_RECORD_NAME = /^[a-z0-9-]{1,40}$/;
/** Largest record Markdown, in UTF-8 bytes. */
export const SKILL_RECORD_MAX_BYTES = 64 * 1024;

export type SkillRecordLine = { type: typeof SKILL_RECORD; skill: string; slug: string; path: string; head: string | null; timestamp: number; session?: string };

/** The record's file name in the session folder, beside `decisions.md`. */
export const skillRecordFile = (skill: string, slug: string) => `${skill}-${slug}.md`;

export function isRecordLine(l: LogLine): l is LogLine & SkillRecordLine {
  return l.type === SKILL_RECORD && typeof l.skill === "string" && typeof l.slug === "string" && typeof l.path === "string";
}

/** Per skill and slug, the latest record line, oldest first. */
export function latestRecords(lines: LogLine[]): SkillRecordLine[] {
  const latest = new Map<string, SkillRecordLine>();
  for (const l of lines) if (isRecordLine(l)) latest.set(`${l.skill}\0${l.slug}`, l);
  return [...latest.values()].sort((a, b) => a.timestamp - b.timestamp);
}

