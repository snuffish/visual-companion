import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { ScreenStatus } from "../../shared/protocol.js";

/** Why a waiting screen was cancelled. Only the ones the user did not choose bring it back after a restart. */
export type CancelReason = "interrupt" | "back-to-cli" | "switch" | "stopped" | "tab-lost";
const RESTORABLE = new Set<string>(["switch", "stopped", "tab-lost"]);

/**
 * One line of `screens.jsonl`: a screen shown under a Claude Code session, or how it closed.
 * A shown line with no closed line is a screen that was still waiting when vc died.
 */
export type ScreenLogLine =
  | { t: "shown"; id: string; file: string; path: string; session: string; at: number }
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

/** Every screen any vc run showed under `sessionId`, looked up in the app-session folders under `roots`. */
export function findScreens(roots: string[], sessionId: string): FoundScreens {
  const shown: { file: string; path: string; closed: ScreenLogLine | undefined }[] = [];
  const seen = new Set<string>();
  const bases = [...new Set(roots)].map((r) => resolve(r, ".visual-companion"));
  // Only screens vc itself saved: a log line can't point the screen route at any other file.
  const ours = (p: string) => bases.some((b) => resolve(p).startsWith(b + sep)) && p.endsWith(".html");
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
        if (l.t !== "shown" || l.session !== sessionId || typeof l.path !== "string" || seen.has(l.path) || !ours(l.path) || !existsSync(l.path)) continue;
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
export function restoredAnswerText(file: string, result: unknown): string {
  return [
    `The user answered screen \`${file}\`. It was shown before vc stopped, so the answer comes as this message instead of a show_screen result:`,
    "",
    "```json",
    JSON.stringify(result, null, 2),
    "```",
  ].join("\n");
}
