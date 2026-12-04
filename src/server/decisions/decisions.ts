import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A pick line in `results.jsonl`, as ScreenBroker.submit writes it. Lines with a `type` are other events. */
export type PickLine = {
  screen: string;
  /** The earlier screen this one is a new version of, when it is one. */
  replaces?: string;
  choices?: string[];
  labels?: Record<string, string>;
  recommended?: string[];
  followedRecommendation?: boolean | null;
  mix?: Record<string, string>;
  scores?: Record<string, Record<string, number>>;
  verdict?: "decide" | "defer" | "delegate";
  head?: string | null;
  message?: string;
  timestamp?: number;
  /** "vc show": a terminal session sent the screen, not the vc session's own Claude. */
  via?: string;
};

/** The `via` of a pick made on a screen that `vc show` sent. */
export const VIA_VC_SHOW = "vc show";

/** The intro line of `decisions.md`. */
export const DECISIONS_INTRO = "One entry per screen sent in this session, oldest first. vc writes this file from `results.jsonl`; edits are overwritten.";

export type RenderOptions = {
  /** Heading level of each entry (2: `##`); the `# Decisions` title is left out when it is above 2. */
  level?: number;
  /** The line under the title; null leaves it out. */
  intro?: string | null;
};

type LogLine = Record<string, unknown>;

/** Every parseable line of `results.jsonl`, oldest first; a torn last line is skipped. */
export function readResultsLog(dir: string): LogLine[] {
  let text = "";
  try {
    text = readFileSync(join(dir, "results.jsonl"), "utf8");
  } catch {
    return [];
  }
  const out: LogLine[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) out.push(v as LogLine);
    } catch {
      // half-written line: skip it
    }
  }
  return out;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** "Toolbar (`b`)", or the bare value when the screen gave no title. */
function named(value: string, labels: Record<string, string> | undefined): string {
  const title = labels?.[value];
  return title && title !== value ? `${oneLine(title)} (\`${value}\`)` : `\`${value}\``;
}

/** A markdown table of the scores, one row per scored option, best total first; [] when nothing was scored. */
export function scoreTable(p: Pick<PickLine, "scores" | "labels">): string[] {
  const rows = Object.entries(p.scores ?? {});
  if (!rows.length) return [];
  const criteria = [...new Set(rows.flatMap(([, r]) => Object.keys(r)))];
  const total = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  const cell = (s: string) => oneLine(s).replace(/\|/g, "\\|");
  return [
    `| Option | ${criteria.map(cell).join(" | ")} | Total |`,
    `| --- | ${criteria.map(() => "---").join(" | ")} | --- |`,
    ...rows.sort((a, b) => total(b[1]) - total(a[1])).map(([c, r]) => `| ${cell(named(c, p.labels))} | ${criteria.map((k) => (k in r ? String(r[k]) : "–")).join(" | ")} | ${total(r)} |`),
  ];
}

/** The verdict line for a pick that was not a decision, or "". */
export function verdictText(p: Pick<PickLine, "verdict">): string {
  return p.verdict === "defer" ? "**Deferred**: decide later" : p.verdict === "delegate" ? "**Delegated**: someone else decides (see the message)" : "";
}

/** "header from Toolbar (`c`), footer from Plain (`a`)", or "" when nothing was mixed in. */
export function mixText(p: Pick<PickLine, "mix" | "labels">): string {
  return Object.entries(p.mix ?? {})
    .map(([part, choice]) => `${oneLine(part)} from ${named(choice, p.labels)}`)
    .join(", ");
}

/**
 * `decisions.md`: one entry per screen the user sent, oldest first, with what they picked, what Claude
 * recommended, whether they followed it, the commit the code was at, and their message.
 */
export function renderDecisions(lines: LogLine[], opts: RenderOptions = {}): string {
  const level = opts.level ?? 2;
  const intro = opts.intro === undefined ? DECISIONS_INTRO : opts.intro;
  const picks = lines.filter((l) => !("type" in l) && typeof l.screen === "string") as PickLine[];
  /** Per mockup, the last approved compare: the commit the build was approved at. */
  const approved = new Map<string, { head: string | null; compare: string }>();
  for (const l of lines) {
    if (l.type === "compare-approved" && typeof l.screen === "string") {
      approved.set(l.screen, { head: typeof l.head === "string" ? l.head : null, compare: typeof l.compare === "string" ? l.compare : "" });
    }
  }
  const lastPick = new Map(picks.map((p, i) => [p.screen, i]));
  const out = level <= 2 ? ["# Decisions", ""] : [];
  if (intro !== null) out.push(intro, "");
  if (!picks.length) out.push("Nothing sent yet.", "");
  picks.forEach((p, i) => {
    out.push(`${"#".repeat(level)} ${i + 1}. ${p.screen}`, "");
    if (p.via === VIA_VC_SHOW) out.push("- **From:** a terminal session (`vc show`)");
    const choices = p.choices ?? [];
    const rec = p.recommended ?? [];
    out.push(`- **Picked:** ${choices.length ? choices.map((c) => named(c, p.labels)).join(", ") : "no option"}`);
    const mix = mixText(p);
    if (mix) out.push(`- **Mixed in:** ${mix}`);
    const verdict = verdictText(p);
    if (verdict) out.push(`- **Answer:** ${verdict}`);
    if (rec.length) {
      const verdict = p.followedRecommendation === true ? "followed" : p.followedRecommendation === false ? "**overridden**" : "no option picked";
      out.push(`- **Recommended:** ${rec.map((c) => named(c, p.labels)).join(", ")} (${verdict})`);
    }
    out.push(`- **Code at:** ${p.head ? `\`${p.head.slice(0, 12)}\`` : "not a git checkout"}`);
    if (typeof p.timestamp === "number") out.push(`- **When:** ${new Date(p.timestamp).toISOString()}`);
    const build = lastPick.get(p.screen) === i ? approved.get(p.screen) : undefined;
    if (build) out.push(`- **Build approved:** ${build.head ? `at \`${build.head.slice(0, 12)}\`` : "outside git"}${build.compare ? ` (${build.compare})` : ""}`);
    const message = (p.message ?? "").trim();
    if (message) out.push("", ...message.split("\n").map((l) => `> ${l}`.trimEnd()));
    const table = scoreTable(p);
    if (table.length) out.push("", ...table);
    out.push("");
  });
  return out.join("\n");
}

/**
 * Rewrites `decisions.md` beside `results.jsonl`: temp file, then rename, mode 0600. `inherited` are the
 * lines of earlier runs this session continues (vc --continue, Resume, a fork from History).
 */
export function writeDecisions(dir: string, inherited: LogLine[] = []): void {
  const path = join(dir, "decisions.md");
  const tmp = `${path}.${process.pid}.tmp`;
  // Earlier runs of the same session first: their lines are all older than this run's.
  writeFileSync(tmp, renderDecisions([...inherited, ...readResultsLog(dir)]), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** Whether the picks followed the recommendation: null when there was none, or nothing was picked. */
export function followedRecommendation(choices: string[], recommended: string[] | undefined): boolean | null {
  if (!recommended?.length || !choices.length) return null;
  return choices.every((c) => recommended.includes(c));
}
