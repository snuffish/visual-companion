import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { ScreenStatus } from "../../shared/protocol.js";

/**
 * Why a waiting screen was cancelled. Only the ones the user did not choose bring it back after a restart.
 * `caller-gone`: the `vc show` command that sent it stopped waiting (Ctrl-C, its timeout, killed).
 */
/** `subagent-ended`: the subagent that showed it stopped, finished or failed. */
export type CancelReason = "interrupt" | "back-to-cli" | "switch" | "stopped" | "tab-lost" | "caller-gone" | "subagent-ended";
const RESTORABLE = new Set<string>(["switch", "stopped", "tab-lost"]);

/**
 * One line of `screens.jsonl`: a screen shown under a Claude Code session, or how it closed.
 * A shown line with no closed line is a screen that was still waiting when vc died.
 */
export type ScreenLogLine =
  /** `via: "cli"`: sent by `vc show` from a terminal, not by this session's Claude. */
  | { t: "shown"; id: string; file: string; path: string; session: string; at: number; via?: "cli" }
  | { t: "closed"; id: string; status: ScreenStatus; reason?: CancelReason; at: number }
  /** This run's session continues `from` (a fork, or --continue after a hand-over): its history is this one's too. */
  | { t: "continues"; session: string; from: string; at: number };

export type FoundScreens = {
  /** Screens shown under the session, oldest first, whose files still exist. */
  screens: { file: string; path: string }[];
  /** The last one was still waiting for the user when vc stopped. */
  pending: boolean;
};

/** Every app-session folder under the artifact roots: `<root>/.visual-companion/<id>/`. */
export function appSessionDirs(roots: string[]): string[] {
  const out: string[] = [];
  for (const root of new Set(roots)) {
    const base = resolve(root, ".visual-companion");
    let dirs: string[];
    try {
      dirs = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      continue;
    }
    for (const d of dirs) out.push(join(base, d));
  }
  return out;
}

export function readLog(path: string): ScreenLogLine[] {
  const out: ScreenLogLine[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as ScreenLogLine);
    } catch {
      // a torn last line from a crash
    }
  }
  return out;
}

const visualCompanionDirs = (roots: string[]) => [...new Set(roots)].map((r) => resolve(r, ".visual-companion"));

/** Only screens vc itself saved: a log line can't point the screen route at any other file. */
const savedByVc = (bases: string[]) => (p: string) => bases.some((b) => resolve(p).startsWith(b + sep)) && p.endsWith(".html");

/** How many screens each session showed, counted like findScreens counts them, for every session under `roots`. */
export function screenCounts(roots: string[]): Map<string, number> {
  const bases = visualCompanionDirs(roots);
  const ours = savedByVc(bases);
  const paths = new Map<string, Set<string>>();
  for (const dir of appSessionDirs(roots)) {
    let lines: ScreenLogLine[];
    try {
      lines = readLog(join(dir, "screens.jsonl"));
    } catch {
      continue; // no screens.jsonl in this run
    }
    for (const l of lines) {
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
  const shown: { file: string; path: string; closed: ScreenLogLine | undefined }[] = [];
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
      const log = join(base, dir, "screens.jsonl");
      if (!existsSync(log)) continue;
      const lines = readLog(log);
      const closed = new Map(lines.filter((l) => l.t === "closed").map((l) => [l.id, l]));
      for (const l of lines) {
        if (l.t !== "shown" || l.via || l.session !== sessionId || typeof l.path !== "string" || seen.has(l.path) || !ours(l.path) || !existsSync(l.path)) continue;
        seen.add(l.path);
        shown.push({ file: l.file, path: l.path, closed: closed.get(l.id) });
      }
    }
  }
  const last = shown[shown.length - 1];
  const end = last?.closed;
  const pending = Boolean(last) && (!end || (end.t === "closed" && end.status === "cancelled" && RESTORABLE.has(end.reason ?? "")));
  return { screens: shown.map(({ file, path }) => ({ file, path })), pending };
}

/** What Claude gets when the user answers a restored screen: no show_screen call is waiting for it. */
/** The chat message that carries the answer to a screen shown with `wait: false`. */
export function detachedAnswerText(file: string, result: unknown, combined?: string): string {
  return [
    `The user answered screen \`${file}\`, which you showed with \`wait: false\`:`,
    "",
    "```json",
    JSON.stringify(combined ? { result, combined } : result, null, 2),
    "```",
  ].join("\n");
}

export function restoredAnswerText(file: string, result: unknown): string {
  return [
    `The user answered screen \`${file}\`. It was shown before vc stopped, so the answer comes as this message instead of a show_screen result:`,
    "",
    "```json",
    JSON.stringify(result, null, 2),
    "```",
  ].join("\n");
}
