import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { getSessionMessages, listSessions, type SDKSessionInfo, type SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import type { MessagePart, UIMessage } from "@tanstack/ai";
import { CAPS, SEARCH_MIN, type SessionMatch, type SessionSummary } from "../../shared/protocol.js";
import { PROJECTS_ROOT } from "./cwd.js";

/** Sessions the History panel lists, and the messages a preview or a switch loads. */
const LIST_LIMIT = 300;
const MESSAGE_LIMIT = 300;

export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ListFn = (opts: { limit: number }) => Promise<SDKSessionInfo[]>;
export type MessagesFn = (id: string) => Promise<SessionMessage[]>;

/**
 * Every project's sessions, newest first; sessions with no folder are left out (nothing to continue in).
 * `screens` counts the screens vc showed per session.
 */
export async function listHistory(list: ListFn = (o) => listSessions(o), screens: ReadonlyMap<string, number> = new Map()): Promise<SessionSummary[]> {
  const all = await list({ limit: LIST_LIMIT });
  return all
    .filter((s) => typeof s.cwd === "string" && s.cwd)
    .map((s) => ({
      sessionId: s.sessionId,
      title: (s.customTitle || s.summary || s.firstPrompt || "Untitled session").slice(0, CAPS.label),
      cwd: s.cwd!,
      lastModified: s.lastModified,
      gitBranch: s.gitBranch ?? null,
      screens: screens.get(s.sessionId) ?? 0,
    }))
    .sort((a, b) => b.lastModified - a.lastModified);
}

/** Harness text Claude Code stores as user turns: slash-command wrappers, reminders, shell echoes. */
const HARNESS = /^\s*<(command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|system-reminder|bash-stdout|bash-stderr|task-notification)\b/;

/** A `! <cmd>` run, from this app or Claude Code's own `!` mode: shown as the command the user typed. */
const BASH_INPUT = /^\s*<bash-input>([\s\S]*?)<\/bash-input>/;
const unescapeTags = (s: string) => s.replace(/<\\\/(bash-input|bash-stdout|bash-stderr)>/g, "</$1>");

type Block = { type?: string; [k: string]: unknown };

const cap = (s: string) => (s.length > CAPS.value ? s.slice(0, CAPS.value) + "…" : s);

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as Block[]).map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : b.type === "image" ? "[image]" : "")).join("\n");
}

/**
 * A stored session as the chat's UIMessages: user text, Claude's text, thinking and tool calls with
 * their results. Subagent turns and harness wrappers are left out; images become "[image]";
 * long tool output is cut like live tool output.
 */
export function toUIMessages(msgs: SessionMessage[], limit = MESSAGE_LIMIT): UIMessage[] {
  const out: UIMessage[] = [];
  let open: UIMessage | null = null;
  for (const m of msgs) {
    if (m.parent_tool_use_id) continue;
    const raw = (m.message ?? {}) as { content?: unknown };
    const blocks: Block[] = typeof raw.content === "string" ? [{ type: "text", text: raw.content }] : Array.isArray(raw.content) ? (raw.content as Block[]) : [];
    if (m.type === "user") {
      const parts: MessagePart[] = [];
      for (const b of blocks) {
        if (b.type === "tool_result") {
          open?.parts.push({ type: "tool-result", toolCallId: String(b.tool_use_id ?? ""), content: cap(resultText(b.content)), state: b.is_error ? "error" : "complete" });
        } else if (b.type === "text" && typeof b.text === "string" && BASH_INPUT.test(b.text)) {
          parts.push({ type: "text", content: `! ${unescapeTags(BASH_INPUT.exec(b.text)![1]!)}` });
        } else if (b.type === "text" && typeof b.text === "string" && b.text.trim() && !HARNESS.test(b.text)) {
          parts.push({ type: "text", content: b.text });
        } else if (b.type === "image") parts.push({ type: "text", content: "[image]" });
      }
      if (parts.length) {
        out.push({ id: m.uuid, role: "user", parts });
        open = null;
      }
    } else if (m.type === "assistant") {
      if (!open) {
        open = { id: m.uuid, role: "assistant", parts: [] };
        out.push(open);
      }
      for (const b of blocks) {
        if (b.type === "text" && typeof b.text === "string") open.parts.push({ type: "text", content: b.text });
        else if (b.type === "thinking" && typeof b.thinking === "string") open.parts.push({ type: "thinking", content: b.thinking });
        else if (b.type === "tool_use") {
          const input = (b.input ?? {}) as Record<string, unknown>;
          open.parts.push({ type: "tool-call", id: String(b.id ?? ""), name: String(b.name ?? "tool"), arguments: JSON.stringify(input), input, state: "input-complete" });
        }
      }
    }
  }
  const all = out.filter((m) => m.parts.length > 0);
  return all.length > limit ? all.slice(all.length - limit) : all;
}

/** The words of a user message, without image placeholders, for matching a live message to a stored one. */
export function promptText(m: UIMessage): string {
  return m.parts
    .map((p) => (p.type === "text" && p.content !== "[image]" ? p.content : ""))
    .join("")
    .trim();
}

/**
 * Where a rewind to just before a user message cuts the stored session: the uuid of the last
 * main-thread entry before that message, or null when the message opened the session.
 * The message is found by its id (this app stamps its own uuid on what it sends); failing that,
 * by its place from the end among the user messages, and then its words must match.
 */
export function rewindPoint(raw: SessionMessage[], target: { messageId: string; fromEnd: number; text: string }): string | null {
  const users = toUIMessages(raw, Infinity).filter((m) => m.role === "user");
  let hit = users.find((m) => m.id === target.messageId);
  if (!hit) {
    const byPlace = users[users.length - 1 - target.fromEnd];
    if (byPlace && promptText(byPlace) === target.text.trim()) hit = byPlace;
  }
  if (!hit) throw new Error("That message is not in the saved session, so it cannot be rewound to.");
  const at = raw.findIndex((m) => m.uuid === hit.id);
  for (let i = at - 1; i >= 0; i--) if (!raw[i]!.parent_tool_use_id) return raw[i]!.uuid;
  return null;
}

/** A session's stored messages, unconverted, for finding a rewind point. */
export async function storedMessages(id: string, read: MessagesFn = (i) => getSessionMessages(i)): Promise<SessionMessage[]> {
  if (!SESSION_ID.test(id)) throw new Error(`"${id}" is not a session id`);
  return read(id);
}

const SEARCH_WORKERS = 8;
const SNIPPET_SIDE = 60;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Session id → transcript path, from one walk of the projects folder. */
async function transcriptIndex(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const dirs = await readdir(root, { withFileTypes: true }).catch(() => []);
  await Promise.all(
    dirs
      .filter((d) => d.isDirectory())
      .map(async (d) => {
        const files = await readdir(join(root, d.name)).catch(() => [] as string[]);
        for (const f of files) if (f.endsWith(".jsonl")) out.set(f.slice(0, -".jsonl".length), join(root, d.name, f));
      }),
  );
  return out;
}

/** The conversation text of one transcript line: user and Claude text, no harness wrappers, tool output or subagent turns. */
function lineText(line: string): string {
  let rec: { type?: unknown; isSidechain?: unknown; message?: { content?: unknown } };
  try {
    rec = JSON.parse(line) as typeof rec;
  } catch {
    return "";
  }
  if (rec.isSidechain === true || (rec.type !== "user" && rec.type !== "assistant")) return "";
  const content = rec.message?.content;
  const blocks: Block[] = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? (content as Block[]) : [];
  return blocks
    .filter((b): b is Block & { text: string } => b.type === "text" && typeof b.text === "string" && !(rec.type === "user" && HARNESS.test(b.text)))
    .map((b) => b.text)
    .join("\n");
}

/**
 * The first place a transcript's conversation mentions `query` (any case), as a one-line snippet,
 * or null. The raw file is checked first, so a transcript without the words is never parsed.
 */
export function findInTranscript(raw: string, query: string): string | null {
  // Transcripts are JSON lines: quotes, backslashes and newlines in the words are escaped there.
  const inJson = new RegExp(escapeRegExp(JSON.stringify(query).slice(1, -1)), "i");
  if (!inJson.test(raw)) return null;
  const inText = new RegExp(escapeRegExp(query), "i");
  for (const line of raw.split("\n")) {
    if (!inJson.test(line)) continue;
    const text = lineText(line);
    const at = text.search(inText);
    if (at < 0) continue;
    const start = Math.max(0, at - SNIPPET_SIDE);
    const end = Math.min(text.length, at + query.length + SNIPPET_SIDE);
    return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
  }
  return null;
}

export type SearchOptions = {
  root?: string;
  read?: (file: string) => Promise<string>;
  /** True once a newer search started: the workers stop and the partial answer is dropped by the tab. */
  stale?: () => boolean;
};

/** The sessions among `ids` whose conversation mentions `query`, in the order of `ids`, each with a snippet. */
export async function searchHistory(query: string, ids: string[], opts: SearchOptions = {}): Promise<SessionMatch[]> {
  const q = query.trim().slice(0, CAPS.label);
  if (q.length < SEARCH_MIN) return [];
  const index = await transcriptIndex(opts.root ?? PROJECTS_ROOT);
  const read = opts.read ?? ((f: string) => readFile(f, "utf8"));
  const queue = ids.filter((id) => index.has(id));
  const hits = new Map<string, string>();
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined && !opts.stale?.(); id = queue.shift()) {
      const raw = await read(index.get(id)!).catch(() => null);
      const snippet = raw === null ? null : findInTranscript(raw, q);
      if (snippet !== null) hits.set(id, snippet);
    }
  };
  await Promise.all(Array.from({ length: SEARCH_WORKERS }, worker));
  return ids.filter((id) => hits.has(id)).map((id) => ({ sessionId: id, snippet: hits.get(id)! }));
}

export async function historyMessages(id: string, read: MessagesFn = (i) => getSessionMessages(i)): Promise<UIMessage[]> {
  if (!SESSION_ID.test(id)) throw new Error(`"${id}" is not a session id`);
  return toUIMessages(await read(id));
}
