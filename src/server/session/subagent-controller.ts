import type { ClientMsg, SubagentInfo, SubagentStep } from "../../shared/protocol.js";
import { checkMessage } from "./caps.js";
import { AGENT_STOPPED, replyError, type HubCore } from "./hub-core.js";
import type { Client } from "./hub-types.js";

/** Characters of pinned steps a note quotes, all together. */
export const NOTE_PINS_CAP = 4096;
/** Pinned steps a note may name. */
const MAX_PINS = 50;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** One pinned step as a quote: a tool call with its status, or text the subagent wrote. */
function quoteStep(step: SubagentStep): string {
  if (step.kind === "tool") return `> ${step.name} · ${oneLine(step.detail)} (${step.status})`;
  return step.text
    .trim()
    .split("\n")
    .map((l) => `> ${l}`.trimEnd())
    .join("\n");
}

/** `Explore · Find the auth code`, or the description alone. */
const title = (s: SubagentInfo) => [s.agentType, s.description].filter(Boolean).join(" · ") || "Subagent";

/**
 * The note the main thread gets about a subagent (D5): who it is about, the user's text, then the
 * pinned steps as quotes (at most NOTE_PINS_CAP characters of them). No host message reaches a
 * subagent, so it says how Claude may pass it on.
 */
export function subagentNoteText(s: SubagentInfo, text: string, pins: number[]): string {
  const who = [`task ${s.id}`, ...(s.name ? [`name ${s.name}`] : [])].join(", ");
  const out = [`About subagent ${title(s)} (${who}): ${text.trim()}`];
  const quotes: string[] = [];
  let used = 0;
  let left = 0;
  for (const n of [...new Set(pins)].sort((a, b) => a - b)) {
    const step = s.steps[n - s.droppedSteps];
    if (!step) continue;
    const q = quoteStep(step);
    if (used + q.length > NOTE_PINS_CAP) {
      left++;
      continue;
    }
    quotes.push(q);
    used += q.length;
  }
  if (quotes.length) out.push("", "The steps the user pinned:", "", quotes.join("\n\n"));
  if (left) out.push("", `(${left} more pinned step${left === 1 ? "" : "s"} left out: over ${NOTE_PINS_CAP} characters.)`);
  out.push(
    "",
    s.status === "running"
      ? `The user cannot reach the subagent directly. If it should hear this, pass it on with SendMessage (to: "${s.name ?? s.id}"); otherwise act on it yourself.`
      : `The subagent has ${s.status === "completed" ? "finished" : s.status}; act on this yourself.`,
  );
  return out.join("\n");
}

/** The viewer's controls over one subagent: Stop (Query.stopTask) and a note to the main thread. */
export class SubagentController {
  constructor(
    private hub: HubCore,
    private subagent: (id: string) => SubagentInfo | undefined,
  ) {}

  handle(client: Client, msg: Extract<ClientMsg, { type: "stop-subagent" | "subagent-note" }>): void {
    if (msg.type === "stop-subagent") void this.stop(client, msg.id);
    else this.note(client, msg);
  }

  private async stop(client: Client, id: unknown): Promise<void> {
    const s = typeof id === "string" ? this.subagent(id) : undefined;
    if (!s) return client.send({ type: "error", message: "No such subagent." });
    if (s.status !== "running") return;
    const agent = this.hub.agent();
    if (!agent || agent.isClosed) return client.send({ type: "error", message: AGENT_STOPPED });
    if (!agent.stopTask) return client.send({ type: "error", message: "This session cannot stop one subagent." });
    this.hub.opts.files.appendEvent({ type: "subagent-stop", background: s.background, timestamp: Date.now() });
    try {
      await agent.stopTask(s.id);
    } catch (e) {
      replyError(client, new Error(`Could not stop the subagent: ${(e as Error).message}`));
    }
  }

  private note(client: Client, msg: Extract<ClientMsg, { type: "subagent-note" }>): void {
    const s = typeof msg.id === "string" ? this.subagent(msg.id) : undefined;
    if (!s) return client.send({ type: "error", message: "No such subagent." });
    const checked = checkMessage(msg.text);
    if (!checked.ok) return client.send({ type: "error", message: checked.error });
    const pins = Array.isArray(msg.pins) ? msg.pins.filter((n): n is number => Number.isInteger(n) && n >= 0).slice(0, MAX_PINS) : [];
    const agent = this.hub.agent();
    if (!agent) return client.send({ type: "error", message: "Wait for Claude Code to start, then send." });
    if (agent.isClosed) return client.send({ type: "error", message: AGENT_STOPPED });
    this.hub.opts.files.appendEvent({ type: "subagent-note", chars: checked.value.length, pins: pins.length, timestamp: Date.now() });
    // As the Live pane's notes go: a turn now, or queued after the running one (Rec 6: never lost).
    this.hub.submit(subagentNoteText(s, checked.value, pins));
    client.send({ type: "subagent-note-sent", id: s.id });
  }
}
