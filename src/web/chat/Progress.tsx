import { useEffect, useState } from "react";
import type { MessagePart, UIMessage } from "@tanstack/ai";
import { useAppHotkeys } from "@tanstack/react-hotkeys";
import { Kbd } from "../chrome/Hotkeys";

export type ToolStatus = "running" | "done" | "error" | "idle";

/** Tool-call id → whether its result came back clean or as an error. */
export function toolResults(messages: readonly UIMessage[]): Map<string, "done" | "error"> {
  const out = new Map<string, "done" | "error">();
  for (const m of messages) {
    for (const p of m.parts) if (p.type === "tool-result") out.set(p.toolCallId, p.state === "error" ? "error" : "done");
  }
  return out;
}

/** A call with no result is running while the turn is live; once the turn ended it is just idle. */
export function toolStatus(part: Extract<MessagePart, { type: "tool-call" }>, results: Map<string, "done" | "error">, live: boolean): ToolStatus {
  const r = results.get(part.id);
  if (r) return r;
  if (part.state === "error") return "error";
  if (part.state === "complete") return "done";
  return live ? "running" : "idle";
}

/** Text that stops changing this long is done; the turn is then wrapping up (hooks, bookkeeping). */
const QUIET_MS = 2500;

/** What Claude is doing now, from the newest part of the conversation. */
export function phaseOf(messages: readonly UIMessage[], results: Map<string, "done" | "error">, quietMs: number): string {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return "Starting";
  const part = last.parts.at(-1);
  if (!part) return "Starting";
  if (part.type === "thinking") return "Thinking";
  if (part.type === "tool-call") return results.has(part.id) ? "Thinking" : `Running ${part.name}`;
  if (part.type === "text") return quietMs < QUIET_MS ? "Writing" : "Finishing up";
  return "Thinking";
}

function elapsed(secs: number): string {
  return secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, "0")}s`;
}

/** Live status row: animated dots, the current phase, time since the turn started, and Stop. */
export function Working(props: { messages: readonly UIMessage[]; results: Map<string, "done" | "error">; since: number; onStop: () => void }) {
  const hotkeys = useAppHotkeys();
  const [now, setNow] = useState(() => Date.now());
  const [lastChange, setLastChange] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => setLastChange(Date.now()), [props.messages]);
  const phase = phaseOf(props.messages, props.results, now - lastChange);
  const secs = Math.max(0, Math.floor((now - props.since) / 1000));
  return (
    <div className="working">
      <span className="dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span role="status">{phase}…</span>
      {secs >= 2 && <span className="elapsed">{elapsed(secs)}</span>}
      <button className="stop" onClick={props.onStop} title="Stop this turn (Esc in the message box)">
        Stop
        <Kbd hotkey={hotkeys["chat.stop"]} />
      </button>
    </div>
  );
}

/** A thinking block: open and streaming while it is the live part, folded once Claude moves on. */
export function Thinking({ text, live }: { text: string; live: boolean }) {
  const body = text.trim();
  if (!body) return live ? <div className="msg-think live">Thinking…</div> : null;
  return (
    <details className={live ? "msg-think live" : "msg-think"} open={live || undefined}>
      <summary>{live ? "Thinking…" : "Thought"}</summary>
      <div className="think-text">{body}</div>
    </details>
  );
}
