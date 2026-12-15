import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuInput,
  TriggerMenuItem,
  TriggerMenuList,
  TriggerMenuStatus,
  type TriggerDefinition,
  type TriggerMenuSelectDetails,
} from "@ui-sdk/react/trigger-menu";
import type { SlashCommandInfo } from "../../shared/protocol";
import { insideOpenFence } from "./fences";
import { ImageView } from "./ImageView";
import { dataUrl, imageFiles, type Attachment } from "./images";

const MENU_MAX = 8;

/** The `/` trigger: at the start of the box, matching the same names `matchCommands` lists. */
function slashTrigger(commands: SlashCommandInfo[]): TriggerDefinition[] {
  return [
    {
      char: "/",
      boundary: "start",
      pattern: /\S/,
      maxLength: 200,
      items: commands.map((c) => ({ value: c.name, label: c.name })),
      filter: (item, query) => item.label.toLowerCase().includes(query.toLowerCase()),
    },
  ];
}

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
  const commands = props.commands ?? [];
  const triggers = useMemo(() => slashTrigger(commands), [commands]);
  // A ref, not state: the menu's own key handler may close it before ours runs in the same event.
  const menuOpen = useRef(false);
  const [compose, setCompose] = useState<HTMLDivElement | null>(null);
  const onSelect = (name: string, details: TriggerMenuSelectDetails) => {
    const key = details.event instanceof KeyboardEvent ? details.event : null;
    // Enter on a fully typed name sends it; Tab always completes.
    if (key?.key === "Enter" && !key.shiftKey && !key.altKey && !key.ctrlKey && !key.metaKey && name === details.match.query) {
      details.preventDefault();
      recall.current = null;
      props.onSend(props.value);
    }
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
    if (e.defaultPrevented) return;
    if (menuOpen.current && ["ArrowUp", "ArrowDown", "Tab", "Escape"].includes(e.key)) return;
    if (menuOpen.current && e.key === "Enter" && !e.ctrlKey && !e.metaKey) return;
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
    // Inside an open ``` block, plain Enter adds a line like in an editor; Enter sends once it is closed.
    if (!e.ctrlKey && !e.metaKey && insideOpenFence(e.currentTarget.value.slice(0, e.currentTarget.selectionStart))) return;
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
    <div ref={setCompose} className={bashMode ? "compose bash" : "compose"} onDragOver={(e) => props.onAttach && e.preventDefault()} onDrop={onDrop}>
      {attachments.length > 0 && (
        <div className="attachments">
          {attachments.map((a, i) => (
            <span key={a.id} className="thumb">
              <ImageView src={dataUrl(a)} alt={`Pasted image ${i + 1}`} />
              <button className="thumb-remove" aria-label={`Remove image ${i + 1}`} onClick={() => props.onRemoveAttachment?.(a.id)}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <TriggerMenu
        triggers={triggers}
        onSelect={onSelect}
        onOpenChange={(open) => {
          menuOpen.current = open;
        }}
      >
        <TriggerMenuInput
          ref={ref}
          rows={1}
          aria-label="Message Claude"
          placeholder="Message Claude…"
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
        <div className="visually-hidden">
          <TriggerMenuStatus />
        </div>
        <TriggerMenuContent className="slash-menu" anchor={compose} side="top" align="start" alignOffset={12} sideOffset={4}>
          <TriggerMenuList aria-label="Slash commands">
            {(state) =>
              matchCommands(`/${state.query}`, commands).map((c) => (
                <TriggerMenuItem key={c.name} value={c.name} label={c.name}>
                  <span className="name">/{c.name}</span>
                  {c.argumentHint && <span className="hint">{c.argumentHint}</span>}
                  {c.description && <span className="desc">{c.description}</span>}
                </TriggerMenuItem>
              ))
            }
          </TriggerMenuList>
        </TriggerMenuContent>
      </TriggerMenu>
      <div className="composer-hint">/ commands · ! shell · ↑ earlier · paste images</div>
      {bashMode && <div className="bash-hint">Shell mode · runs in the session folder; the output joins the conversation</div>}
    </div>
  );
}
