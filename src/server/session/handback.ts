import { chmodSync, existsSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Handback } from "../../shared/protocol.js";
import type { Contract } from "../decisions/contract.js";
import { contractFile } from "./session-store.js";

export const HANDBACK_FILE = "handback.md";

/** Longest last reply the note quotes; the copy's transcript has the rest. */
const REPLY_MAX = 4000;

export type HandbackInput = {
  /** The session Back returns to. */
  originalId: string;
  /** vc's copy, which holds the app's conversation. */
  copyId: string;
  /** The vc session folder: result.json, decisions.md, contract-*.json. */
  dir: string;
  resultPath: string;
  /** File names of the screens shown, oldest first. */
  screens: string[];
  contracts: Contract[];
  /** Claude's last reply in the app, as plain text. */
  lastReply: string | null;
};

/**
 * The note the original session reads when the user goes back to it: what the app's copy decided
 * and where it is on disk. Plain markdown with absolute paths; nothing in it is the session key.
 */
export function renderHandback(i: HandbackInput): string {
  const lines = [
    "# Visual Companion hand-back",
    "",
    `The Visual Companion ran as a copy of session ${i.originalId} and has stopped. Continue in session ${i.originalId}; nobody continues the copy.`,
    "",
    `- Copy session: ${i.copyId} (its transcript holds the whole app conversation)`,
    `- Session folder: ${i.dir}`,
    `- Last pick: ${i.resultPath}`,
  ];
  const decisions = join(i.dir, "decisions.md");
  if (existsSync(decisions)) lines.push(`- Decision log: ${decisions}`);
  if (i.screens.length) lines.push(`- Screens shown: ${i.screens.join(", ")}`);
  if (i.contracts.length) {
    lines.push("", "## Build contracts", "");
    for (const c of i.contracts) {
      const open = c.rows.filter((r) => !r.agreed).length;
      lines.push(`- ${c.screen}: ${c.state}, ${c.rows.length} rows${open ? `, ${open} not agreed` : ""} (${join(i.dir, contractFile(c.screen))})`);
    }
  }
  if (i.lastReply?.trim()) {
    const reply = i.lastReply.trim();
    lines.push("", "## Claude's last reply in the app", "", reply.length > REPLY_MAX ? `${reply.slice(0, REPLY_MAX)}…` : reply);
  }
  return lines.join("\n") + "\n";
}

/** The one line that sends the original session to the note: printed on exit and offered on the page. */
export function handbackMessage(path: string): string {
  return `The Visual Companion session is done. Read ${path} and continue from it.`;
}

/** Writes `handback.md` in the session folder (temp file, rename, mode 0600) and returns the hand-back. */
export function writeHandback(i: HandbackInput): Handback {
  const path = join(i.dir, HANDBACK_FILE);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, renderHandback(i), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
  return { path, message: handbackMessage(path) };
}
