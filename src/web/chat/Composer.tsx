import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import type { SlashCommandInfo } from "../../shared/protocol";
import { dataUrl, imageFiles, type Attachment } from "./images";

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
