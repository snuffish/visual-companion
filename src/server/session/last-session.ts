import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SESSION_ID } from "./history.js";
import { shellQuote } from "../util/shell-quote.js";
import { VC_DIR } from "./session-store.js";

/** The last Claude Code session vc ran in a repo, for `vc --continue` and the resume line. */
export type LastSession = {
  sessionId: string;
  cwd: string;
  /** The trust answer it ran with: project settings and hooks loaded or not. */
  trusted: boolean;
  /** Back to CLI was used: a terminal may now be appending to the same session. */
  handedOver: boolean;
  at: number;
};

export function lastSessionPath(artifactRoot: string): string {
  return join(artifactRoot, VC_DIR, "last-session.json");
}

/** Written beside it and renamed over it, mode 0600: a crash mid-write never leaves half a file. */
export function writeLastSession(artifactRoot: string, value: LastSession): void {
  const dir = join(artifactRoot, VC_DIR);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = lastSessionPath(artifactRoot);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** The stored session, or null when there is none or the file is not one vc wrote. */
export function readLastSession(artifactRoot: string): LastSession | null {
  try {
    const v = JSON.parse(readFileSync(lastSessionPath(artifactRoot), "utf8")) as Partial<LastSession>;
    if (typeof v.sessionId !== "string" || !SESSION_ID.test(v.sessionId) || typeof v.cwd !== "string") return null;
    return { sessionId: v.sessionId, cwd: v.cwd, trusted: v.trusted === true, handedOver: v.handedOver === true, at: typeof v.at === "number" ? v.at : 0 };
  } catch {
    return null;
  }
}

/** Marks the stored session as handed over to the terminal, if it is that session. */
export function markHandedOver(artifactRoot: string, sessionId: string): void {
  const last = readLastSession(artifactRoot);
  if (last && last.sessionId === sessionId) writeLastSession(artifactRoot, { ...last, handedOver: true, at: Date.now() });
}

export type ContinueTarget = { sessionId: string; cwd: string; trusted: boolean; fork: boolean; note: string | null };

/**
 * What `vc --continue` resumes. Sessions are kept per folder, so another folder is refused.
 * After Back to CLI the terminal may be writing to that session too, so it forks unless `--force`.
 */
export function continueTarget(last: LastSession | null, cwd: string, force: boolean): ContinueTarget {
  if (!last) throw new Error("There is no earlier vc session for this repository. Run vc to start one.");
  if (last.cwd !== cwd) throw new Error(`The last vc session ran in ${last.cwd}, not here. Run vc --continue from that folder.`);
  if (last.handedOver && !force) {
    return {
      sessionId: last.sessionId,
      cwd,
      trusted: true,
      fork: true,
      note: `Session ${last.sessionId.slice(0, 8)} was handed to the terminal, so vc continues it as a copy. Use --force to resume it in place once the terminal is closed.`,
    };
  }
  return { sessionId: last.sessionId, cwd, trusted: last.trusted, fork: false, note: null };
}

/** The line vc prints when it stops, so the session can be picked up again. */
export function resumeLine(sessionId: string, cwd: string): string {
  return `\nTo continue this session: cd ${shellQuote(cwd)} && vc --continue\n  (or in a terminal: claude --resume ${sessionId})\n`;
}
