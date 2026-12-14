import { existsSync, readdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { ScreenStatus } from "../../shared/protocol.js";
import { appSessionDirs, readJsonl, SCREENS_LOG, vcDir } from "../session/session-store.js";
import { isRestorable } from "../session/pending-work.js";

/**
 * Why a waiting screen was cancelled. Only the ones the user did not choose bring it back after a restart.
 * `caller-gone`: the `vc show` command that sent it stopped waiting (Ctrl-C, its timeout, killed).
 */
/** `subagent-ended`: the subagent that showed it stopped, finished or failed. */
export type CancelReason = "interrupt" | "back-to-cli" | "switch" | "stopped" | "tab-lost" | "caller-gone" | "subagent-ended";

/**
 * One line of `screens.jsonl`: a screen shown under a Claude Code session, or how it closed.
 * A shown line with no closed line is a screen that was still waiting when vc died.
 */
export type ScreenLogLine =
  /** `via: "cli"`: sent by `vc show` from a terminal, not by this session's Claude. `asker: "subagent"`: a subagent showed it. `done`: brought back after a restart already answered or closed. */
  | { t: "shown"; id: string; file: string; path: string; session: string; at: number; via?: "cli"; asker?: "subagent"; done?: true }
  | { t: "closed"; id: string; status: ScreenStatus; reason?: CancelReason; at: number }
  /** This run's session continues `from` (a fork, or --continue after a hand-over): its history is this one's too. */
  | { t: "continues"; session: string; from: string; at: number };

export type FoundScreens = {
  /**
   * Screens shown under the session, oldest first, whose files still exist. `waiting`: it still waited
   * for the user when vc stopped (main's screens only: a subagent's caller is gone); `at`: when it was shown.
   */
  screens: { file: string; path: string; waiting?: true; at?: number }[];
  /** At least one of them was still waiting. */
  pending: boolean;
};

/** A run's `screens.jsonl`; empty when the run showed no screen. */
export const readScreenLog = (dir: string) => readJsonl<ScreenLogLine>(join(dir, SCREENS_LOG));

const visualCompanionDirs = (roots: string[]) => [...new Set(roots)].map(vcDir);

/** Only screens vc itself saved: a log line can't point the screen route at any other file. */
const savedByVc = (bases: string[]) => (p: string) => bases.some((b) => resolve(p).startsWith(b + sep)) && p.endsWith(".html");

/** How many screens each session showed, counted like findScreens counts them, for every session under `roots`. */
export function screenCounts(roots: string[]): Map<string, number> {
  const bases = visualCompanionDirs(roots);
  const ours = savedByVc(bases);
  const paths = new Map<string, Set<string>>();
  for (const dir of appSessionDirs(roots)) {
    for (const l of readScreenLog(dir)) {
      if (l.t !== "shown" || typeof l.session !== "string" || typeof l.path !== "string" || !ours(l.path) || !existsSync(l.path)) continue;
      paths.set(l.session, (paths.get(l.session) ?? new Set()).add(l.path));
    }
  }
  return new Map([...paths].map(([session, set]) => [session, set.size]));
}

/**
 * Every screen any vc run showed under `sessionId`, looked up in the app-session folders under `roots`.
 * Screens `vc show` sent are left out: their caller is gone after a restart, and an answer would
 * otherwise reach this session's Claude as a message.
 */
export function findScreens(roots: string[], sessionId: string): FoundScreens {
  const shown: { file: string; path: string; at: number; subagent: boolean; done: boolean; closed: ScreenLogLine | undefined }[] = [];
  const seen = new Set<string>();
  const bases = visualCompanionDirs(roots);
  const ours = savedByVc(bases);
  for (const base of bases) {
    let dirs: string[];
    try {
      dirs = readdirSync(base);
    } catch {
      continue;
    }
    for (const dir of dirs) {
      const lines = readScreenLog(join(base, dir));
      const closed = new Map(lines.filter((l) => l.t === "closed").map((l) => [l.id, l]));
      for (const l of lines) {
        if (l.t !== "shown" || l.via || l.session !== sessionId || typeof l.path !== "string" || seen.has(l.path) || !ours(l.path) || !existsSync(l.path)) continue;
        seen.add(l.path);
        shown.push({ file: l.file, path: l.path, at: l.at, subagent: l.asker === "subagent", done: l.done === true, closed: closed.get(l.id) });
      }
    }
  }
  // Each asker had at most one open screen: every one still waiting comes back, not only the last.
  const waits = (s: (typeof shown)[number]) => !s.subagent && !s.done && (!s.closed || (s.closed.t === "closed" && s.closed.status === "cancelled" && isRestorable(s.closed.reason)));
  const screens = shown.map((s) => ({ file: s.file, path: s.path, ...(waits(s) ? { waiting: true as const, ...(typeof s.at === "number" ? { at: s.at } : {}) } : {}) }));
  return { screens, pending: screens.some((s) => s.waiting) };
}

