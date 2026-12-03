import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { ChatMarkdown } from "./ChatMarkdown";
import { UsageMeter } from "./UsageMeter";
import { dataUrl, imageFiles, type Attachment } from "./images";
import type { MessagePart, UIMessage } from "@tanstack/ai";
import { Thinking, toolStatus } from "./progress";
import { useAppHotkeys, useFormatForDisplay, useHotkey } from "@tanstack/react-hotkeys";
import { HotkeyHint, OverlayScope } from "./hotkeys";
import { BASH_FLAG, NOTICE_FLAG, type BashResult, type ApprovalAnswer, type ApprovalCard, type AuthState, type Card, type Handover, type SlashCommandInfo, type TrustCard, type UsageInfo } from "../../server/protocol";

export function TopBar(props: {
  context: string;
  auth: AuthState;
  stopped: boolean;
  handedOver: boolean;
  connected: boolean;
  unreachable?: boolean;
  backPressed: boolean;
  onBack: () => void;
  onShortcuts?: () => void;
  onHistory?: () => void;
  /** Downloads the session as one HTML file; absent before a session exists. */
  onExport?: () => void;
  /** Tooltip after an export: where it was saved, or why it failed. */
  exportNote?: string;
  exporting?: boolean;
  usage?: UsageInfo;
  /** The alerts bell, mounted by the app. */
  alerts?: ReactNode;
  /** The build contract chip, when there is a contract. */
  contract?: ReactNode;
  /** Model, effort and mode menu. */
  sessionMenu?: ReactNode;
}) {
  const hotkeys = useAppHotkeys();
  const format = useFormatForDisplay();
  const shortcutsKey = hotkeys["app.shortcuts"].hotkey;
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
      {!props.handedOver && props.contract}
      {!props.connected && !props.stopped && (
        <span className="conn">
          {props.unreachable ? "Can't reach vc. If it stopped, run vc again and open the link it prints." : "Reconnecting…"}
        </span>
      )}
      <span className="spacer" />
      {!props.handedOver && props.sessionMenu}
      {props.usage && !props.handedOver && <UsageMeter usage={props.usage} />}
      {!props.handedOver && props.alerts}
      {props.onExport && (
        <button
          className="btn-ghost"
          onClick={props.onExport}
          disabled={props.exporting}
          title={props.exportNote ?? "Save every screen, your picks, comments, scores and contracts as one HTML file to share"}
        >
          {props.exporting ? "⇩ Exporting…" : "⇩ Export"}
        </button>
      )}
      {props.onHistory && !props.handedOver && (
        <button className="btn-ghost" onClick={props.onHistory} title="Past sessions in every project">
          ☰ History
        </button>
      )}
      {props.onShortcuts && (
        <button
          className="btn-ghost"
          onClick={props.onShortcuts}
          aria-label="Keyboard shortcuts"
          title={shortcutsKey ? `Keyboard shortcuts (${format(shortcutsKey)})` : "Keyboard shortcuts"}
        >
          ⌨
        </button>
      )}
      {!props.handedOver && (
        <button className={props.backPressed ? "btn-ghost pressed" : "btn-ghost"} onClick={props.onBack} disabled={props.stopped}>
          ⟲ Back to CLI<HotkeyHint hotkey={hotkeys["app.back"]} />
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

export const partText = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.content : "")).join("");

/** A `! <cmd>` result; empty output says so, a failure shows its exit code. */
function BashOutput({ result }: { result: BashResult }) {
  const status = result.timedOut ? "stopped after 2 minutes" : result.exitCode ? `exit code ${result.exitCode}` : result.exitCode === null ? "did not run to the end" : "";
  return (
    <div className="msg-bash" data-failed={Boolean(status) || undefined}>
      <pre>{result.output || "(no output)"}</pre>
      {status && <div className="bash-status">{status}</div>}
    </div>
  );
}

/**
 * One chat message. `live` is true for the newest message while the turn runs: its last thinking
 * block streams open and its tool calls without a result show as running.
 */
export function ChatItem({
  message,
  results = new Map(),
  live = false,
  onRewind,
}: {
  message: UIMessage;
  results?: Map<string, "done" | "error">;
  live?: boolean;
  /** Set on the user's messages when the chat can be rewound to just before them. */
  onRewind?: () => void;
}) {
  if (message.role === "system") {
    const bash = message.metadata?.[BASH_FLAG] as BashResult | undefined;
    if (bash) return <BashOutput result={bash} />;
    return message.metadata?.[NOTICE_FLAG] ? <div className="msg-notice">{partText(message)}</div> : null;
  }
  if (message.role === "user") {
    const images = message.parts.flatMap((p) => (p.type === "image" && p.source.type === "data" ? [{ mimeType: p.source.mimeType, data: p.source.value }] : []));
    const text = partText(message);
    const rewind = onRewind && (
      <button className="rewind" title="Rewind the conversation to before this message and edit it" aria-label="Rewind to here" onClick={onRewind}>
        ↺ Rewind
      </button>
    );
    return (
      <div className={/^! /.test(text) ? "msg-user bash" : "msg-user"}>
        {images.length > 0 && (
          <div className="msg-images">
            {images.map((img, i) => (
              <img key={i} src={dataUrl(img)} alt={`Image ${i + 1}`} />
            ))}
          </div>
        )}
        {text}
        {rewind}
      </div>
    );
  }
  if (message.role !== "assistant") return null;
  const lastIndex = message.parts.length - 1;
  const out: ReactNode[] = [];
  let run: { start: number; calls: ToolCallPart[] } | null = null;
  const flush = () => {
    if (!run) return;
    if (run.calls.length >= GROUP_MIN) out.push(<ToolGroup key={`g${run.start}`} calls={run.calls} results={results} live={live} />);
    else for (const c of run.calls) out.push(<ToolLine key={c.id} part={c} results={results} live={live} />);
    run = null;
  };
  message.parts.forEach((part, i) => {
    // The question card shows AskUserQuestion; a tool line would repeat it. Results show as the line's status.
    if (part.type === "tool-result" || (part.type === "tool-call" && part.name === "AskUserQuestion")) return;
    if (part.type === "tool-call" && part.name !== SHOW_SCREEN) {
      run ??= { start: i, calls: [] };
      run.calls.push(part);
      return;
    }
    const isLive = live && i === lastIndex;
    // Parts that render nothing do not split a run of tool calls.
    if (part.type === "text" && !part.content.trim()) return;
    if (part.type === "thinking" && !part.content.trim() && !isLive) return;
    if (part.type !== "text" && part.type !== "thinking" && part.type !== "tool-call") return;
    flush();
    if (part.type === "text") {
      out.push(
        <div key={i} className="msg-ai md">
          <ChatMarkdown source={part.content} />
        </div>,
      );
    } else if (part.type === "thinking") out.push(<Thinking key={i} text={part.content} live={isLive} />);
    else out.push(<ToolLine key={i} part={part} results={results} live={live} />);
  });
  flush();
  return <>{out}</>;
}

type ToolCallPart = Extract<MessagePart, { type: "tool-call" }>;

/** Runs of this many tool calls or more fold into one collapsible group. */
const GROUP_MIN = 3;

function ToolLine({ part, results, live }: { part: ToolCallPart; results: Map<string, "done" | "error">; live: boolean }) {
  return (
    <div className="msg-tool" data-status={toolStatus(part, results, live)}>
      {toolLine(part)}
    </div>
  );
}

/** `mcp__server__tool` → `tool`, for the group's tally. */
const shortName = (name: string) => name.replace(/^mcp__.+?__/, "");

/**
 * A run of tool calls, folded: `12 tool calls · Read 6, Bash 6`. While one is running the
 * summary also shows that call, so the fold never hides what Claude is doing now.
 */
function ToolGroup({ calls, results, live }: { calls: ToolCallPart[]; results: Map<string, "done" | "error">; live: boolean }) {
  const statuses = calls.map((c) => toolStatus(c, results, live));
  const failed = statuses.filter((s) => s === "error").length;
  const running = calls.find((_, i) => statuses[i] === "running");
  const status = running ? "running" : failed ? "error" : statuses.includes("idle") ? "idle" : "done";
  const tally = new Map<string, number>();
  for (const c of calls) tally.set(shortName(c.name), (tally.get(shortName(c.name)) ?? 0) + 1);
  const names = [...tally].map(([n, k]) => (k > 1 ? `${n} ${k}` : n)).join(", ");
  return (
    <details className="msg-tools" data-status={status}>
      <summary>
        {calls.length} tool calls · {names}
        {failed > 0 && <span className="tools-failed"> · {failed} failed</span>}
        {running && <span className="tools-now">{toolLine(running)}</span>}
      </summary>
      <div className="tools-list">
        {calls.map((c, i) => (
          <div key={c.id || i} className="msg-tool" data-status={statuses[i]}>
            {toolLine(c)}
          </div>
        ))}
      </div>
    </details>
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

const MENU_MAX = 8;

/** The commands a `/token` typed at the start of the box could mean: prefix matches first, then substring. */
export function matchCommands(value: string, commands: SlashCommandInfo[]): SlashCommandInfo[] {
  const m = /^\/(\S*)$/.exec(value);
  if (!m) return [];
  const q = m[1].toLowerCase();
  const starts: SlashCommandInfo[] = [];
  const inside: SlashCommandInfo[] = [];
  for (const c of commands) {
    const n = c.name.toLowerCase();
    if (n.startsWith(q)) starts.push(c);
    else if (q && n.includes(q)) inside.push(c);
  }
  return [...starts, ...inside].slice(0, MENU_MAX);
}

export function Composer(props: {
  disabled: boolean;
  onSend: (text: string) => void;
  value: string;
  onChange: (v: string) => void;
  onEscape?: () => void;
  /** Pasted images waiting to go with the next message. */
  attachments?: Attachment[];
  onAttach?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
  /** Bumped by the parent to put the caret at the end of the box (after a quote). */
  focusSignal?: number;
  /** Slash commands and skills for the `/` menu. */
  commands?: SlashCommandInfo[];
  /** Messages the user sent, oldest first: Arrow Up and Down step through them. */
  history?: string[];
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // While stepping through history: which entry shows, and the draft to come back to.
  const recall = useRef<{ index: number; draft: string } | null>(null);
  const history = props.history ?? [];
  const showRecalled = (text: string) => {
    props.onChange(text);
    // After React writes the value: caret at the end, like a shell.
    requestAnimationFrame(() => {
      const el = ref.current;
      if (el) el.setSelectionRange(el.value.length, el.value.length);
    });
  };
  /** Arrow Up on the first line goes back a message; Arrow Down on the last line goes forward. */
  const stepHistory = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || !history.length) return false;
    const el = e.currentTarget;
    if (el.selectionStart !== el.selectionEnd) return false;
    const before = el.value.slice(0, el.selectionStart);
    const after = el.value.slice(el.selectionEnd);
    if (e.key === "ArrowUp") {
      if (before.includes("\n")) return false;
      const index = (recall.current?.index ?? history.length) - 1;
      if (index < 0) return true;
      recall.current = { index, draft: recall.current?.draft ?? props.value };
      showRecalled(history[index]!);
      return true;
    }
    if (e.key === "ArrowDown" && recall.current) {
      if (after.includes("\n")) return false;
      const index = recall.current.index + 1;
      if (index >= history.length) {
        const draft = recall.current.draft;
        recall.current = null;
        showRecalled(draft);
      } else {
        recall.current = { ...recall.current, index };
        showRecalled(history[index]!);
      }
      return true;
    }
    return false;
  };
  const bashMode = /^\s*!/.test(props.value);
  const [active, setActive] = useState(0);
  // The menu closes on Escape and reopens when the text changes.
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const matches = matchCommands(props.value, props.commands ?? []);
  const menuOpen = !props.disabled && matches.length > 0 && closedFor !== props.value;
  const current = Math.min(active, Math.max(matches.length - 1, 0));
  useEffect(() => setActive(0), [props.value]);
  const complete = (c: SlashCommandInfo) => {
    props.onChange(`/${c.name} `);
    setClosedFor(null);
  };
  const attachments = props.attachments ?? [];
  useEffect(() => {
    const el = ref.current;
    if (!el || !props.focusSignal) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [props.focusSignal]);
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = imageFiles(e.clipboardData);
    if (!files.length || !props.onAttach) return;
    // A copied web page carries text too; paste that as usual and attach the images.
    if (!e.clipboardData.getData("text/plain")) e.preventDefault();
    props.onAttach(files);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    const files = imageFiles(e.dataTransfer);
    if (!files.length || !props.onAttach) return;
    e.preventDefault();
    props.onAttach(files);
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight + 2, 160) + "px";
  }, [props.value]);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menuOpen && !e.nativeEvent.isComposing) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setActive((current + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
        return;
      }
      const pick = matches[current];
      const typed = props.value.slice(1);
      // Enter on a fully typed name sends it; Tab always completes.
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && pick.name !== typed)) {
        e.preventDefault();
        complete(pick);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setClosedFor(props.value);
        return;
      }
    }
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.nativeEvent.isComposing && stepHistory(e)) {
      e.preventDefault();
      return;
    }
    if (e.key === "Escape" && props.onEscape && !e.nativeEvent.isComposing) {
      e.preventDefault();
      props.onEscape();
      return;
    }
    if (e.key !== "Enter" || e.nativeEvent.isComposing || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      // Browsers add no line break for Ctrl/Cmd+Enter, so insert one at the caret.
      const el = e.currentTarget;
      el.setRangeText("\n", el.selectionStart, el.selectionEnd, "end");
      props.onChange(el.value);
      return;
    }
    if (props.value.trim() || attachments.length) {
      recall.current = null;
      props.onSend(props.value);
    }
  };
  return (
    <div className={bashMode ? "compose bash" : "compose"} onDragOver={(e) => props.onAttach && e.preventDefault()} onDrop={onDrop}>
      {attachments.length > 0 && (
        <div className="attachments">
          {attachments.map((a, i) => (
            <span key={a.id} className="thumb">
              <img src={dataUrl(a)} alt={`Pasted image ${i + 1}`} />
              <button aria-label={`Remove image ${i + 1}`} onClick={() => props.onRemoveAttachment?.(a.id)}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {menuOpen && (
        <ul className="slash-menu" role="listbox" id="slash-menu" aria-label="Slash commands">
          {matches.map((c, i) => (
            <li
              key={c.name}
              id={`slash-opt-${i}`}
              role="option"
              aria-selected={i === current}
              className={i === current ? "on" : undefined}
              // mousedown, not click: the textarea must keep focus.
              onMouseDown={(e) => {
                e.preventDefault();
                complete(c);
                ref.current?.focus();
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="name">/{c.name}</span>
              {c.argumentHint && <span className="hint">{c.argumentHint}</span>}
              {c.description && <span className="desc">{c.description}</span>}
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={ref}
        role="combobox"
        aria-expanded={menuOpen}
        aria-controls="slash-menu"
        aria-autocomplete="list"
        aria-activedescendant={menuOpen ? `slash-opt-${current}` : undefined}
        rows={1}
        aria-label="Message Claude"
        placeholder="Message Claude…  (Enter to send, Ctrl+Enter for a new line, ↑ for earlier messages, / for commands, ! for shell, paste images)"
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => {
          // Typing keeps the recalled text as the new draft.
          recall.current = null;
          props.onChange(e.target.value);
        }}
        onKeyDown={onKey}
        onPaste={onPaste}
      />
      {bashMode && <div className="bash-hint">Shell mode · runs in the session folder; the output joins the conversation</div>}
    </div>
  );
}

type BackToCliProps = { cards: Card[]; screenFile: string | null; onStay: () => void; onGo: () => void };

/** Its own exclusive hotkey scope: while it is open, Esc stays, Mod+Enter goes and the page's shortcuts wait. */
export function BackToCliDialog(props: BackToCliProps) {
  return (
    <OverlayScope scope="back-to-cli">
      <BackToCliBody {...props} />
    </OverlayScope>
  );
}

function BackToCliBody(props: BackToCliProps) {
  useHotkey("Escape", props.onStay);
  useHotkey("Mod+Enter", props.onGo);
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
          <button className="btn-blue" onClick={props.onGo}>
            Stop and hand over<HotkeyHint hotkey="Mod+Enter" />
          </button>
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
