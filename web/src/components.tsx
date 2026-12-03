import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { MessagePart, UIMessage } from "@tanstack/ai";
import { NOTICE_FLAG, type ApprovalAnswer, type ApprovalCard, type AuthState, type Card, type Handover, type TrustCard } from "../../server/protocol";

export function TopBar(props: {
  context: string;
  auth: AuthState;
  stopped: boolean;
  handedOver: boolean;
  connected: boolean;
  backPressed: boolean;
  onBack: () => void;
}) {
  const badge = props.stopped ? (
    <span className="badge badge-off">Stopped</span>
  ) : props.auth === "subscription" ? (
    <span className="badge badge-ok">Subscription</span>
  ) : props.auth === "failed" ? (
    <span className="badge badge-bad">Not subscription</span>
  ) : (
    <span className="badge badge-off">Starting…</span>
  );
  return (
    <div className="bar">
      <span className="bar-title">Visual Companion</span>
      <span className="bar-context" title={props.context}>{props.context}</span>
      {badge}
      {!props.connected && !props.stopped && <span className="conn">Reconnecting…</span>}
      <span className="spacer" />
      {!props.handedOver && (
        <button className={props.backPressed ? "btn-ghost pressed" : "btn-ghost"} onClick={props.onBack} disabled={props.stopped}>
          ⟲ Back to CLI
        </button>
      )}
    </div>
  );
}

const SHOW_SCREEN = "mcp__vc__show_screen";

/** Black-box text of a tool call: its command, path or short input summary. */
function toolDetail(input: Record<string, unknown>): string {
  const pick = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : undefined);
  return pick("command") ?? pick("file_path") ?? pick("notebook_path") ?? pick("url") ?? pick("pattern") ?? JSON.stringify(input);
}

function toolInput(part: Extract<MessagePart, { type: "tool-call" }>): Record<string, unknown> {
  if (part.input && typeof part.input === "object") return part.input as Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(part.arguments || "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** `▸ tool · detail`, cut at 120 characters. */
export function toolLine(part: Extract<MessagePart, { type: "tool-call" }>): string {
  const input = toolInput(part);
  if (part.name === SHOW_SCREEN) return `▸ show_screen · ${String(input.file ?? "")} · waiting for Send`;
  const detail = toolDetail(input);
  return `▸ ${part.name} · ${detail.length > 120 ? detail.slice(0, 120) + "…" : detail}`;
}

const partText = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.content : "")).join("");

export function ChatItem({ message }: { message: UIMessage }) {
  if (message.role === "system") {
    return message.metadata?.[NOTICE_FLAG] ? <div className="msg-notice">{partText(message)}</div> : null;
  }
  if (message.role === "user") return <div className="msg-user">{partText(message)}</div>;
  if (message.role !== "assistant") return null;
  return (
    <>
      {message.parts.map((part, i) => {
        if (part.type === "text") return part.content.trim() ? <div key={i} className="msg-ai">{part.content}</div> : null;
        // The question card shows AskUserQuestion; a tool line would repeat it.
        if (part.type === "tool-call" && part.name !== "AskUserQuestion") return <div key={i} className="msg-tool">{toolLine(part)}</div>;
        return null;
      })}
    </>
  );
}

export function ApprovalCardView({ card, onAnswer }: { card: ApprovalCard; onAnswer: (a: ApprovalAnswer) => void }) {
  const [denying, setDenying] = useState(false);
  const [note, setNote] = useState("");
  return (
    <div className="card-amber" data-card={card.id}>
      <div className="card-h">Approve {card.tool}?</div>
      <div className="card-code">{card.detail}</div>
      {card.rule && (
        <div className="card-rule">
          Always saves <code>{card.rule}</code> · this session only
        </div>
      )}
      {denying && (
        <input
          className="deny-note"
          autoFocus
          placeholder="Tell Claude why or what to do instead (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && onAnswer({ decision: "deny", note })}
        />
      )}
      <div className="row">
        {denying ? (
          <>
            <button className="btn-deny" onClick={() => onAnswer({ decision: "deny", note })}>Deny</button>
            <button className="btn-ghost" onClick={() => setDenying(false)}>Back</button>
          </>
        ) : (
          <>
            <button className="btn-blue" onClick={() => onAnswer({ decision: "allow" })}>Allow</button>
            {card.rule && <button className="btn-ghost" onClick={() => onAnswer({ decision: "always" })}>Always</button>}
            <button className="btn-deny" onClick={() => setDenying(true)}>Deny…</button>
          </>
        )}
      </div>
    </div>
  );
}

export function TrustCardView({ card, onAnswer }: { card: TrustCard; onAnswer: (trusted: boolean) => void }) {
  return (
    <div className="card-amber" data-card={card.id}>
      <div className="card-h">Load this folder's settings?</div>
      <div className="card-code">{card.cwd}</div>
      <div className="card-text">Its project hooks, skills and permissions run when Claude starts. Your user settings load either way.</div>
      <div className="row">
        <button className="btn-blue" onClick={() => onAnswer(true)}>Trust</button>
        <button className="btn-ghost" onClick={() => onAnswer(false)}>User settings only</button>
      </div>
    </div>
  );
}

export function QuestionStub({ count }: { count: number }) {
  return <div className="stub">❓ Question 1 of {count} · answer in the pane →</div>;
}

export function Composer(props: { disabled: boolean; onSend: (text: string) => void; value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight + 2, 160) + "px";
  }, [props.value]);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (props.value.trim()) props.onSend(props.value);
    }
  };
  return (
    <div className="compose">
      <textarea
        ref={ref}
        rows={1}
        aria-label="Message Claude"
        placeholder="Message Claude…  (Ctrl+Enter)"
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.value)}
        onKeyDown={onKey}
      />
    </div>
  );
}

export function BackToCliDialog(props: { cards: Card[]; screenFile: string | null; onStay: () => void; onGo: () => void }) {
  const waiting = props.cards.filter((c) => c.kind !== "trust").length;
  return (
    <div className="shade" role="dialog" aria-modal="true">
      <div className="dialog">
        <h4>Stop here and continue in the terminal?</h4>
        <ul>
          {waiting > 0 && (
            <li>
              {waiting} {waiting === 1 ? "approval" : "approvals"} waiting → <b>denied</b>
            </li>
          )}
          {props.screenFile && (
            <li>
              Screen <i>{props.screenFile}</i> waiting → <b>cancelled</b> (your picks so far are saved)
            </li>
          )}
          {waiting === 0 && !props.screenFile && <li>Nothing is waiting on you.</li>}
        </ul>
        <div className="row">
          <button className="btn-ghost" onClick={props.onStay} autoFocus>Stay</button>
          <button className="btn-blue" onClick={props.onGo}>Stop and hand over</button>
        </div>
      </div>
    </div>
  );
}

export function HandoverPage({ handover }: { handover: Handover }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(handover.command).then(() => setCopied(true));
  };
  return (
    <div className="done">
      <h3>Continue in your terminal</h3>
      <p>Run this in a terminal; the conversation, picks and mockups carry over.</p>
      <div className="cmd">
        <span>{handover.command}</span>
        <button className="copy" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
      </div>
      <p>
        Last pick and build contract: <span className="mono" style={{ color: "#d1d1d6" }}>{handover.resultPath}</span>
      </p>
      {handover.originalId && (
        <p style={{ marginTop: 6 }}>
          Your original terminal session ({handover.originalId.slice(0, 8)}) is older than this one: don't continue there.
        </p>
      )}
    </div>
  );
}
