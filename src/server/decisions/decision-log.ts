import { readResultsLog, writeDecisions, type PickLine } from "./decisions.js";
import type { SessionFiles } from "../session/session-files.js";

type Line = Record<string, unknown>;

/**
 * Which lines a read covers. `run`: the runs this session continues, then everything in this run's folder.
 * `lineage`: the continued runs, then this run's lines that belong to the session chain (or to no session yet).
 */
export type LogScope = "run" | "lineage";

/**
 * The session's decision log: `results.jsonl` (what the user picked, and the events around the picks) and the
 * `decisions.md` made from it. Every write goes through here, so `decisions.md` is rebuilt after each one in
 * one place; a failed rebuild is warned about and never thrown, because the lines are the record.
 * One log per `SessionFiles`: `decisionLog(files)`.
 */
export class DecisionLog {
  /** Pick and compare lines of earlier runs of this session's chain, for `decisions.md`. */
  private inherited: Line[] = [];
  /** The sessions this run continues (restoreSession's lineage). */
  private lineage = new Set<string>();

  constructor(private files: SessionFiles) {}

  /** The user's pick on a screen: `result.json` and a `results.jsonl` line. A failed write throws: nothing was recorded. */
  appendPick(line: Line): void {
    this.files.writeResult(line);
    this.rebuild();
  }

  /** A line that is not a pick (it has a `type`: compare-approved, skill-record, mix-waived). */
  appendEvent(line: { type: string } & Line): void {
    this.files.appendLog(line);
    this.rebuild();
  }

  /** This run continues earlier sessions: their lines come first in every read, and `decisions.md` shows them. */
  continue(from: { lineage: Iterable<string>; inherited: Line[] }): void {
    this.inherited = from.inherited;
    this.lineage = new Set(from.lineage);
    if (this.inherited.length) this.rebuild();
  }

  /** The user switched to another session: nothing of the earlier chain counts any more. */
  reset(): void {
    this.inherited = [];
    this.lineage = new Set();
  }

  lines(scope: LogScope = "run"): Line[] {
    const own = readResultsLog(this.files.dir);
    if (scope === "run") return [...this.inherited, ...own];
    // A line with no session (written before one was known) counts as this lineage's.
    const sessions = new Set<unknown>([...this.lineage, this.files.session, ...this.inherited.map((l) => l.session)]);
    return [...this.inherited, ...own.filter((l) => l.session === undefined || sessions.has(l.session))];
  }

  /** The user's picks, oldest first. */
  picks(scope: LogScope = "run"): PickLine[] {
    return this.lines(scope).filter((l) => !("type" in l) && typeof l.screen === "string") as PickLine[];
  }

  events(type: string, scope: LogScope = "run"): Line[] {
    return this.lines(scope).filter((l) => l.type === type);
  }

  private rebuild(): void {
    try {
      writeDecisions(this.files.dir, this.inherited);
    } catch (e) {
      process.stderr.write(`vc: could not write decisions.md: ${(e as Error).message}\n`);
    }
  }
}

const LOGS = new WeakMap<SessionFiles, DecisionLog>();

/** The one decision log over a session's files. */
export function decisionLog(files: SessionFiles): DecisionLog {
  let log = LOGS.get(files);
  if (!log) LOGS.set(files, (log = new DecisionLog(files)));
  return log;
}
