import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { MessagePart, UIMessage } from "@tanstack/ai";
import { BASH_FLAG, NOTICE_FLAG, type BashResult } from "../../shared/protocol";
import { OverlayScope } from "../chrome/Hotkeys";
import { ChatMarkdown } from "./ChatMarkdown";
import { CodeBlock, CodePreview } from "./CodeBlock";
import { splitFences } from "./fences";
import { ImageView } from "./ImageView";
import { dataUrl } from "./images";
import { Thinking, toolStatus } from "./Progress";
import { AGENT_TOOLS } from "./Subagents";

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
  if (AGENT_TOOLS.has(part.name) && typeof input.description === "string") {
    return `▸ ${part.name} · ${[input.subagent_type, input.description].filter((x) => typeof x === "string" && x).join(" · ")}`;
  }
  const detail = toolDetail(input);
  return `▸ ${part.name} · ${detail.length > 120 ? detail.slice(0, 120) + "…" : detail}`;
}

/**
 * `<message id>:<part index>` of each turn's final reply: the last non-empty assistant text before
 * the next user message. A turn still running (`busy`, the last one) has none yet.
 */
export function finalReplies(messages: readonly UIMessage[], busy = false): Set<string> {
  const out = new Set<string>();
  let last: string | null = null;
  for (const m of messages) {
    if (m.role === "user") {
      if (last) out.add(last);
      last = null;
    }
    if (m.role !== "assistant") continue;
    m.parts.forEach((p, i) => {
      if (p.type === "text" && p.content.trim()) last = `${m.id}:${i}`;
    });
  }
  if (last && !busy) out.add(last);
  return out;
}

/** A reply bubble with Preview under it, right-aligned: the reply's Markdown, large in the preview modal. */
function ReplyWithPreview({ markdown, children }: { markdown: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="msg-ai-wrap">
      {children}
      <div className="msg-ai-actions">
        <button type="button" className="msg-ai-preview" title="Open this reply large, rendered or as its Markdown source" onClick={() => setOpen(true)}>
          Preview
        </button>
      </div>
      {open &&
        createPortal(
          <OverlayScope scope="code-preview">
            <CodePreview text={markdown} lang="md" onClose={() => setOpen(false)} />
          </OverlayScope>,
          document.body,
        )}
    </div>
  );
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

/** The user's own words stay as typed; only their ``` blocks show as code, with Preview and Copy. */
function UserText({ text }: { text: string }) {
  const segments = splitFences(text);
  if (!segments.some((s) => s.kind === "code")) return <>{text}</>;
  return (
    <>
      {segments.map((s, i) =>
        s.kind === "text" ? (
          s.text
        ) : (
          <CodeBlock key={i}>
            <code className={s.lang ? `language-${s.lang}` : undefined}>{s.code}</code>
          </CodeBlock>
        ),
      )}
    </>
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
  onOpenAgent,
  replies,
}: {
  message: UIMessage;
  /** The turns' final replies (finalReplies): each gets Preview under its bubble. */
  replies?: Set<string>;
  results?: Map<string, "done" | "error">;
  live?: boolean;
  /** The viewer opener for the subagent an Agent tool call started; undefined when it has none. */
  onOpenAgent?: (toolCallId: string) => (() => void) | undefined;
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
      // data-who: the turn's who line, drawn by CSS (::before), so the text stays the message's own.
      <div className={/^! /.test(text) ? "msg-user bash" : "msg-user"} data-who="You">
        {images.length > 0 && (
          <div className="msg-images">
            {images.map((img, i) => (
              <ImageView key={i} src={dataUrl(img)} alt={`Image ${i + 1}`} />
            ))}
          </div>
        )}
        <UserText text={text} />
        {rewind}
      </div>
    );
  }
  if (message.role !== "assistant") return null;
  const lastIndex = message.parts.length - 1;
  const out: ReactNode[] = [];
  let run: { start: number; calls: ToolCallPart[] } | null = null;
  /** Only the reply's first text part carries the who line: a multi-part reply is one turn. */
  let who = false;
  const flush = () => {
    if (!run) return;
    if (run.calls.length >= GROUP_MIN) out.push(<ToolGroup key={`g${run.start}`} calls={run.calls} results={results} live={live} />);
    else for (const c of run.calls) out.push(<ToolLine key={c.id} part={c} results={results} live={live} />);
    run = null;
  };
  message.parts.forEach((part, i) => {
    // The question card shows AskUserQuestion; a tool line would repeat it. Results show as the line's status.
    if (part.type === "tool-result" || (part.type === "tool-call" && part.name === "AskUserQuestion")) return;
    // A subagent call stands alone, so its line can open the viewer.
    if (part.type === "tool-call" && part.name !== SHOW_SCREEN && !AGENT_TOOLS.has(part.name)) {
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
      const first = !who;
      who = true;
      const bubble = (
        <div key={i} className="msg-ai md" data-who={first ? "Claude" : undefined}>
          <ChatMarkdown source={part.content} />
        </div>
      );
      out.push(
        replies?.has(`${message.id}:${i}`) ? (
          <ReplyWithPreview key={i} markdown={part.content}>
            {bubble}
          </ReplyWithPreview>
        ) : (
          bubble
        ),
      );
    } else if (part.type === "thinking") out.push(<Thinking key={i} text={part.content} live={isLive} />);
    else out.push(<ToolLine key={i} part={part} results={results} live={live} onOpen={onOpenAgent?.(part.id)} />);
  });
  flush();
  return <>{out}</>;
}

type ToolCallPart = Extract<MessagePart, { type: "tool-call" }>;

/** Runs of this many tool calls or more fold into one collapsible group. */
const GROUP_MIN = 3;

function ToolLine({ part, results, live, onOpen }: { part: ToolCallPart; results: Map<string, "done" | "error">; live: boolean; onOpen?: () => void }) {
  if (onOpen) {
    return (
      <button className="msg-tool msg-agent" data-status={toolStatus(part, results, live)} onClick={onOpen} title="Show what this subagent did">
        <span>{toolLine(part)}</span>
        <span className="msg-agent-view">View ›</span>
      </button>
    );
  }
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
