import { useEffect, useRef, useState } from "react";
import type { SubagentInfo, SubagentStep } from "../../shared/protocol";
import { Kbd } from "../chrome/Hotkeys";
import { AppDialog } from "../ui/AppDialog";
import { ChatMarkdown } from "./ChatMarkdown";

/** Tool names of the main thread's subagent calls: Agent, and Task on older CLIs. */
export const AGENT_TOOLS = new Set(["Agent", "Task"]);

/** Re-renders every `ms` while `on`, for elapsed times. */
function useNow(on: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [on, ms]);
  return now;
}

export function elapsed(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  return secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, "0")}s`;
}

const tokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

/** `Explore · Find the auth code`, or just the description. */
export const subagentTitle = (s: SubagentInfo) => [s.agentType, s.description].filter(Boolean).join(" · ") || "Subagent";

/** `34s · 12 tools · 18k tokens` */
function stats(s: SubagentInfo, now: number): string {
  const parts = [elapsed((s.endedAt ?? now) - s.startedAt)];
  if (s.toolUses) parts.push(`${s.toolUses} tool${s.toolUses === 1 ? "" : "s"}`);
  if (s.tokens) parts.push(`${tokens(s.tokens)} tokens`);
  return parts.join(" · ");
}

const STATUS_LABEL: Record<SubagentInfo["status"], string> = { running: "Running", completed: "Done", failed: "Failed", stopped: "Stopped" };

/** The latest tool call of a running subagent, as `Read · src/app.ts`. */
function lastStep(s: SubagentInfo): string | null {
  for (let i = s.steps.length - 1; i >= 0; i--) {
    const st = s.steps[i]!;
    if (st.kind === "tool") return `${st.name} · ${st.detail}`;
  }
  return null;
}

/**
 * The rail's strip above the message box while subagents run: how many, the newest one and what it
 * does now. Click opens the viewer on it.
 */
export function SubagentBar({ subagents, onOpen, onStop }: { subagents: SubagentInfo[]; onOpen: (id: string) => void; onStop?: (id: string) => void }) {
  const running = subagents.filter((s) => s.status === "running");
  const now = useNow(running.length > 0);
  if (!running.length) return null;
  const newest = running[running.length - 1]!;
  const step = lastStep(newest);
  return (
    <div className="subagent-bar-row">
      <button className="subagent-bar" onClick={() => onOpen(newest.id)} title="Show what the subagents are doing">
        <span className="subagent-count">
          <i className="subagent-dot" data-status="running" aria-hidden="true" />
          {running.length === 1 ? "1 agent running" : `${running.length} agents running`}
        </span>
        <span className="subagent-now">
          <span className="subagent-name">{subagentTitle(newest)}</span>
          {step && <span className="subagent-step">{step}</span>}
        </span>
        <span className="subagent-time">{elapsed(now - newest.startedAt)}</span>
        <span className="subagent-view">View ›</span>
      </button>
      {onStop && (
        <button className="subagent-stop" title={`Stop ${subagentTitle(newest)}; Claude's turn goes on`} aria-label={`Stop ${subagentTitle(newest)}`} onClick={() => onStop(newest.id)}>
          ■ Stop
        </button>
      )}
    </div>
  );
}

function Step({ step, pinned, onPin }: { step: SubagentStep; pinned: boolean; onPin?: () => void }) {
  const pin = onPin && (
    <button className={pinned ? "step-pin on" : "step-pin"} aria-pressed={pinned} title={pinned ? "Unpin: leave this step out of the note" : "Pin: quote this step in your note to Claude"} onClick={onPin}>
      {pinned ? "📌 Pinned" : "📌"}
    </button>
  );
  if (step.kind === "text") {
    return (
      <div className={pinned ? "subagent-step-row pinned" : "subagent-step-row"}>
        <div className="msg-ai md subagent-text">
          <ChatMarkdown source={step.text} />
        </div>
        {pin}
      </div>
    );
  }
  return (
    <div className={pinned ? "subagent-step-row pinned" : "subagent-step-row"}>
      <div className="msg-tool" data-status={step.status}>
        ▸ {step.name} · {step.detail}
      </div>
      {pin}
    </div>
  );
}

/** Sends the viewer's note on Mod+Enter in its box. */
const NOTE_KEY = "Mod+Enter";

/** The viewer's box for a note to Claude about one subagent, with the count of pinned steps. */
function NoteBox({ subagent, pins, disabled, onSend }: { subagent: SubagentInfo; pins: number; disabled: boolean; onSend: (text: string) => void }) {
  const [text, setText] = useState("");
  useEffect(() => setText(""), [subagent.id]);
  const send = () => {
    if (!text.trim() || disabled) return;
    onSend(text);
    setText("");
  };
  return (
    <div className="subagent-note">
      <textarea
        aria-label="Note to Claude about this subagent"
        placeholder={`Tell Claude about ${subagentTitle(subagent)}: what to change, what to look at…`}
        value={text}
        rows={2}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
      />
      <div className="subagent-note-foot">
        <span>{pins ? `${pins} pinned step${pins === 1 ? "" : "s"} go with it` : "Pin steps above to quote them"}</span>
        <button className="send" disabled={disabled || !text.trim()} onClick={send}>
          Send to Claude
          <Kbd hotkey={NOTE_KEY} />
        </button>
      </div>
    </div>
  );
}

type PanelProps = {
  subagents: SubagentInfo[];
  selected: string | null;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** Stop one running subagent; absent hides Stop. */
  onStop?: (id: string) => void;
  /** A note to Claude about a subagent, with the step numbers pinned; absent hides the box and the pins. */
  onNote?: (id: string, text: string, pins: number[]) => void;
  /** Bumped when a note reached Claude: the pins of that subagent clear. */
  noteSent?: { id: string; n: number } | null;
  disabled?: boolean;
};

/** Full-window viewer: every subagent of the session on the left, the chosen one's work on the right. */
export function SubagentPanel(props: PanelProps) {
  return (
    <AppDialog scope="subagents" label="Subagents" open onOpenChange={(next) => !next && props.onClose()} className="subagents-dialog">
      <SubagentPanelBody {...props} />
    </AppDialog>
  );
}

function SubagentPanelBody({ subagents, selected, onSelect, onClose, onStop, onNote, noteSent, disabled = false }: PanelProps) {
  /** Pinned step numbers per subagent: client state, cleared once its note is sent. */
  const [pins, setPins] = useState<Record<string, number[]>>({});
  useEffect(() => {
    if (noteSent) setPins((p) => ({ ...p, [noteSent.id]: [] }));
  }, [noteSent]);
  const togglePin = (id: string, n: number) =>
    setPins((p) => {
      const list = p[id] ?? [];
      return { ...p, [id]: list.includes(n) ? list.filter((x) => x !== n) : [...list, n] };
    });
  const now = useNow(subagents.some((s) => s.status === "running"));
  const current = subagents.find((s) => s.id === selected) ?? subagents[subagents.length - 1] ?? null;
  // Newest first in the list: the one just started is the one the user is most likely after.
  const ordered = [...subagents].reverse();
  // Follow new steps while the reader is at the bottom, like the chat; another subagent starts at its end.
  const log = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    pinned.current = true;
  }, [current?.id]);
  useEffect(() => {
    const el = log.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [current?.id, current?.steps.length, current?.status]);
  return (
    <div className="history subagents">
      <div className="history-list">
        <div className="history-head">
          <strong className="subagents-heading">Subagents</strong>
          <button className="btn-ghost" onClick={onClose}>
            Close
            <Kbd hotkey="Escape" />
          </button>
        </div>
        <div className="history-scroll">
          {ordered.length === 0 && <div className="history-empty">No subagents in this session yet.</div>}
          {ordered.map((s) => (
            <button key={s.id} className={s.id === current?.id ? "history-item selected" : "history-item"} onClick={() => onSelect(s.id)}>
              <span className="history-row">
                <i className="subagent-dot" data-status={s.status} aria-hidden="true" />
                <span className="history-title">{subagentTitle(s)}</span>
              </span>
              <span className="history-meta">
                {STATUS_LABEL[s.status]}
                {s.background ? " · background" : ""} · {stats(s, now)}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="history-preview">
        {current ? (
          <>
            <div className="history-preview-head">
              <div>
                <div className="history-preview-title">{subagentTitle(current)}</div>
                <div className="history-meta">
                  {STATUS_LABEL[current.status]}
                  {current.background ? " · background" : ""} · {stats(current, now)}
                  {current.name ? ` · name ${current.name}` : ""}
                </div>
              </div>
              {onStop && current.status === "running" && (
                <button className="subagent-stop" disabled={disabled} title="Stop this subagent; Claude's turn goes on" onClick={() => onStop(current.id)}>
                  ■ Stop
                </button>
              )}
            </div>
            <div
              ref={log}
              className="chat history-chat subagent-log"
              onScroll={(e) => {
                const el = e.currentTarget;
                pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
              }}
            >
              {current.prompt && (
                <details className="subagent-prompt">
                  <summary>Prompt</summary>
                  <div className="md">
                    <ChatMarkdown source={current.prompt} />
                  </div>
                </details>
              )}
              {current.droppedSteps > 0 && <div className="msg-notice">{current.droppedSteps} earlier steps are not kept.</div>}
              {current.steps.map((st, i) => {
                const n = current.droppedSteps + i;
                return (
                  <Step key={st.kind === "tool" ? st.id : `t${n}`} step={st} pinned={(pins[current.id] ?? []).includes(n)} onPin={onNote ? () => togglePin(current.id, n) : undefined} />
                );
              })}
              {current.status === "running" && (
                <div className="working" role="status">
                  <span className="dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>Working…</span>
                </div>
              )}
              {current.status !== "running" && (current.result || current.summary) && (
                <div className="subagent-result" data-status={current.status}>
                  <div className="subagent-result-label">{current.result ? "Result" : "Summary"}</div>
                  <div className="md">
                    <ChatMarkdown source={current.result ?? current.summary ?? ""} />
                  </div>
                </div>
              )}
            </div>
            {onNote && <NoteBox subagent={current} pins={(pins[current.id] ?? []).length} disabled={disabled} onSend={(text) => onNote(current.id, text, pins[current.id] ?? [])} />}
          </>
        ) : (
          <div className="history-empty">Subagents Claude starts show here.</div>
        )}
      </div>
    </div>
  );
}
