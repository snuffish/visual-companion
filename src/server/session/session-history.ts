import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Contract } from "../decisions/contract.js";
import { readResultsLog } from "../decisions/decisions.js";
import { appSessionDirs, readLog } from "../screens/screen-log.js";

/** Session id → the session it continues, from the `continues` lines each vc run wrote to its `screens.jsonl`. */
export function parents(roots: string[]): Map<string, string> {
  const parent = new Map<string, string>();
  for (const dir of appSessionDirs(roots)) {
    try {
      for (const l of readLog(join(dir, "screens.jsonl"))) if (l.t === "continues" && typeof l.from === "string") parent.set(l.session, l.from);
    } catch {
      // no screens.jsonl in this run
    }
  }
  return parent;
}

/**
 * The session and every session it continues, newest first, from the `continues` lines that each
 * vc run wrote to its `screens.jsonl`. A fork of a fork reaches back to the first.
 */
export function lineage(roots: string[], sessionId: string): string[] {
  const parent = parents(roots);
  const out = [sessionId];
  for (let at = parent.get(sessionId); at && !out.includes(at); at = parent.get(at)) out.push(at);
  return out;
}

/** The latest saved contract per mockup among the given sessions. */
export function findContracts(roots: string[], sessions: Set<string>): Contract[] {
  const best = new Map<string, Contract>();
  for (const dir of appSessionDirs(roots)) {
    let names: string[];
    try {
      names = readdirSync(dir).filter((n) => /^contract-.+\.json$/.test(n));
    } catch {
      continue;
    }
    for (const n of names) {
      try {
        const c = JSON.parse(readFileSync(join(dir, n), "utf8")) as Contract;
        if (!c || typeof c.screen !== "string" || typeof c.updatedAt !== "number" || !Array.isArray(c.rows)) continue;
        if (typeof c.session !== "string" || !sessions.has(c.session)) continue;
        const have = best.get(c.screen);
        if (!have || have.updatedAt < c.updatedAt) best.set(c.screen, c);
      } catch {
        // half-written or foreign file
      }
    }
  }
  return [...best.values()];
}

/**
 * Pick and compare lines the given sessions wrote in other runs, oldest first, for `decisions.md`.
 * `except` is this run's own folder: its lines are read from its own results.jsonl.
 */
export function findDecisionLines(roots: string[], sessions: Set<string>, except: string): Record<string, unknown>[] {
  const skip = resolve(except);
  const lines: Record<string, unknown>[] = [];
  for (const dir of appSessionDirs(roots)) {
    if (resolve(dir) === skip) continue;
    for (const l of readResultsLog(dir)) if (typeof l.session === "string" && sessions.has(l.session)) lines.push(l);
  }
  const when = (l: Record<string, unknown>) => (typeof l.timestamp === "number" ? l.timestamp : 0);
  return lines.sort((a, b) => when(a) - when(b));
}
