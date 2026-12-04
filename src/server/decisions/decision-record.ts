import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { Contract, ContractStore } from "./contract.js";
import { readResultsLog, type PickLine } from "./decisions.js";
import { logParts } from "../../shared/result-fields.js";
import type { SessionFiles } from "../session/session-files.js";

/** Where records go, relative to the repository root. */
export const RECORDS_DIR = join("docs", "decisions");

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

/** Markdown table cell: one line, pipes escaped. */
const cell = (s: string | number) => String(s).replace(/\s+/g, " ").replace(/\|/g, "\\|").trim() || "–";
const named = (v: string, labels?: Record<string, string>) => (labels?.[v] && labels[v] !== v ? `${labels[v]} (\`${v}\`)` : `\`${v}\``);

export type RecordInput = {
  number: number;
  contract: Contract;
  /** The last pick sent on the contract's mockup, if there was one. */
  pick: PickLine | null;
  /** The approved compare: the commit it was at and the compare screen. */
  approved: { head: string | null; compare: string } | null;
  session: string | null;
  date: Date;
};

/** A short, ADR-style record of one approved build: what was picked, how it was built, where it was approved. */
export function renderDecisionRecord(r: RecordInput): string {
  const { contract: c, pick } = r;
  const stem = c.screen.replace(/\.html$/, "");
  const out = [`# ${String(r.number).padStart(4, "0")}. ${stem}`, ""];
  out.push(`- **Status:** Approved`);
  out.push(`- **Date:** ${r.date.toISOString().slice(0, 10)}`);
  out.push(`- **Mockup:** \`${c.screen}\` (contract version ${c.version})`);
  out.push(`- **Build approved at:** ${r.approved?.head ? `\`${r.approved.head.slice(0, 12)}\`` : "not recorded"}`);
  if (r.session) out.push(`- **Claude Code session:** \`${r.session}\``);
  out.push("", "## Decision", "");
  const extra = pick ? logParts(pick, { record: true }) : { items: [], tables: [] };
  if (pick && (pick.choices?.length || pick.recommended?.length || extra.items.length)) {
    const choices = pick.choices ?? [];
    out.push(`- **Picked:** ${choices.length ? choices.map((v) => named(v, pick.labels)).join(", ") : "no option"}`);
    out.push(...extra.items);
    if (pick.recommended?.length) {
      const verdict = pick.followedRecommendation === true ? "followed" : pick.followedRecommendation === false ? "overridden" : "no option picked";
      out.push(`- **Recommended:** ${pick.recommended.map((v) => named(v, pick.labels)).join(", ")} (${verdict})`);
    }
  } else out.push(`The mockup \`${c.screen}\` was agreed as shown.`);
  const message = (pick?.message ?? "").trim();
  if (message) out.push("", ...message.split("\n").map((l) => `> ${l}`.trimEnd()));
  for (const t of extra.tables) out.push("", `### ${t.heading}`, "", ...t.lines);
  out.push("", "## What was built", "", "| Region | Label | Look | Content | Lines | Replaces |", "| --- | --- | --- | --- | --- | --- |");
  for (const row of c.rows) out.push(`| ${cell(row.region)} | ${cell(row.label)} | ${cell(row.look)} | ${cell(row.content)} | ${cell(row.lines)} | ${cell(row.replaces)} |`);
  out.push("", "_Written by Visual Companion when the build was approved against the mockup._", "");
  return out.join("\n");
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

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "decision";

/**
 * Writes the record as `<dir>/NNNN-<mockup>.md`, never over an existing file (the next number is taken
 * instead). Returns its path relative to `root`.
 */
export function writeDecisionRecord(root: string, render: (n: number) => string, screen: string): string {
  const dir = join(root, RECORDS_DIR);
  mkdirSync(dir, { recursive: true });
  for (let n = nextNumber(dir), tries = 0; tries < 20; n++, tries++) {
    const path = join(dir, `${String(n).padStart(4, "0")}-${slug(screen.replace(/\.html$/, ""))}.md`);
    try {
      writeFileSync(path, render(n), { flag: "wx" });
      return relative(root, path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  throw new Error(`Could not find a free record number in ${dir}`);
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
  writeFileSync(statePath, JSON.stringify({ allowed: [...roots] }, null, 2) + "\n", { mode: 0o600 });
}

export type SaveDeps = {
  contracts: ContractStore;
  files: SessionFiles;
  /** The session folder; records go to its repository's top folder. */
  cwd: string;
  /** Asks the user once per repository; true when they allow it. */
  confirm: (tool: string, detail: string) => Promise<boolean>;
  repoRoot?: (cwd: string) => Promise<string>;
  now?: () => Date;
};

export const CONFIRM_TOOL = "Save decision records to the repository";

/**
 * "Save to repo" on an approved contract: writes `docs/decisions/NNNN-<mockup>.md` in the session's
 * repository and marks the contract recorded. The first save in a repository asks the user to allow
 * the folder; the answer is kept beside vc's other state. Nothing is committed.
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
  const lines = [...d.files.inherited, ...readResultsLog(d.files.dir)];
  const pick = ([...lines].reverse().find((l) => !("type" in l) && l.screen === screen) as PickLine | undefined) ?? null;
  const ap = [...lines].reverse().find((l) => l.type === "compare-approved" && l.screen === screen);
  const approved = ap ? { head: typeof ap.head === "string" ? ap.head : null, compare: typeof ap.compare === "string" ? ap.compare : "" } : null;
  const date = (d.now ?? (() => new Date()))();
  const path = writeDecisionRecord(root, (number) => renderDecisionRecord({ number, contract: c, pick, approved, session: c.session ?? d.files.session ?? null, date }), screen);
  // The contract may have moved on while the card was open: mark what is there now.
  const now = d.contracts.get(screen) ?? c;
  d.contracts.save({ ...now, recorded: path });
  return path;
}
