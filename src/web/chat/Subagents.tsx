import { useEffect, useRef, useState } from "react";
import { useHotkey } from "@tanstack/react-hotkeys";
import type { SubagentInfo, SubagentStep } from "../../shared/protocol";
import { Kbd, OverlayScope } from "../chrome/Hotkeys";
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
export function SubagentBar({ subagents, onOpen }: { subagents: SubagentInfo[]; onOpen: (id: string) => void }) {
  const running = subagents.filter((s) => s.status === "running");
  const now = useNow(running.length > 0);
  if (!running.length) return null;
  const newest = running[running.length - 1]!;
  const step = lastStep(newest);
  return (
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
  );
}

function Step({ step }: { step: SubagentStep }) {
  if (step.kind === "text") {
    return (
      <div className="msg-ai md subagent-text">
        <ChatMarkdown source={step.text} />
      </div>
    );
  }
  return (
    <div className="msg-tool" data-status={step.status}>
      ▸ {step.name} · {step.detail}
    </div>
  );
}

/** Full-window viewer: every subagent of the session on the left, the chosen one's work on the right. */
export function SubagentPanel(props: { subagents: SubagentInfo[]; selected: string | null; onSelect: (id: string) => void; onClose: () => void }) {
  return (
    <OverlayScope scope="subagents">
      <SubagentPanelBody {...props} />
    </OverlayScope>
  );
}

function SubagentPanelBody({ subagents, selected, onSelect, onClose }: { subagents: SubagentInfo[]; selected: string | null; onSelect: (id: string) => void; onClose: () => void }) {
  useHotkey("Escape", onClose);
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
    <div className="history subagents" role="dialog" aria-label="Subagents">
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
                </div>
              </div>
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
              {current.steps.map((st, i) => (
                <Step key={st.kind === "tool" ? st.id : `t${i}`} step={st} />
              ))}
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
          </>
        ) : (
          <div className="history-empty">Subagents Claude starts show here.</div>
        )}
      </div>
    </div>
  );
}
