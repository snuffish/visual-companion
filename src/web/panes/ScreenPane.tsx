import { useAppHotkeys, type Hotkey } from "@tanstack/react-hotkeys";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { Kbd } from "../chrome/Hotkeys";
import { TokensPanel } from "./TokensPanel";
import { ZoomControl } from "./ZoomControl";
import { LIVE_KEY } from "./LivePane";
import { CAPS, type ScreenCard, type Verdict } from "../../shared/protocol";
import { DRAW_TOOLS, QUOTE_MAX, VIEWPORTS, type TokenInfo, frameKeyEvent, screenMessage, screenOrigin, type DrawTool, type ParentMsg, type ScreenState } from "../../shared/frame-protocol";
import type { QuoteSelection } from "../chat/Quote";
import { loadScreenDraft, saveScreenDraft } from "../state/screen-draft";

/** What Send collects: the picks, and the combined markup when the user looked at a mixed pick combined. */
export type Collected = ScreenState & { combined?: string };

export type ScreenPaneHandle = {
  /** Decide, defer or delegate: what the user chose next to Send. */
  verdict: () => Verdict;
  /** Current picks from the frame (asks it, falls back to the last state it reported); `combined` as above. */
  collect: () => Promise<Collected>;
  /** The footer's optional message for the whole screen, trimmed. */
  note: () => string;
  /** The user has picked, typed or commented here and not sent it: a new screen waits in the inbox instead. */
  dirty: () => boolean;
  /** Accept recommended: the frame picks the recommendation and answers with it, marked `acceptedDefault`; null when not offered. */
  accept: () => Promise<Collected | null>;
};

import { ACCEPT_KEY } from "../chrome/pane-keys";
/** The pane's own key (src/web/chrome/pane-keys.ts). */
export { ACCEPT_KEY };

/** What the user has put on a screen, to tell a touched one from a fresh one (ranks and sliders start set). */
function inputSig(s: ScreenState): string {
  return JSON.stringify([s.choices, s.fields, s.ranks, s.sliders, s.comments.length, s.drawings?.length ?? 0, s.edits?.length ?? 0, s.tokens ?? null, s.mix ?? null, s.scores ?? null]);
}

const EMPTY: ScreenState = { choices: [], fields: {}, ranks: {}, sliders: {}, comments: [] };

type Props = {
  screen: ScreenCard;
  /** Set once the user sent this screen: it stays in view, dimmed, until Claude shows the next one. */
  sent?: { busy: boolean } | null;
  disabled: boolean;
  onSend: () => void;
  onEvent: (event: unknown) => void;
  /** Text selected in the frame, placed in viewport coordinates; null when the selection ends. */
  onSelection?: (q: QuoteSelection | null) => void;
  /** Where this screen sits among every screen shown, with the step buttons (absent at either end). */
  nav?: ScreenNav;
  /** An earlier screen, looked at again: read-only, nothing reaches Claude. `onExit` returns to the current one. */
  preview?: { onExit: () => void; exitLabel: string } | null;
  /** Kept mounted but out of view while an earlier screen is previewed, so its picks survive. */
  hidden?: boolean;
  /** Opens the compare view for this screen; absent when there is nothing to compare it with. */
  onCompare?: () => void;
  /** Opens the Live pane (the user's running app). */
  onLive?: () => void;
  /** Opens the surfaces pane (A2UI, experimental); absent while no surface is open. */
  onSurfaces?: () => void;
  /** Set while the screen waits for the user: picks and the note are saved under it and put back after a reload. */
  draftKey?: string;
  /** Hides the chat so the screen fills the window, or brings it back; absent hides the button. */
  onMaximize?: () => void;
  maximized?: boolean;
  /** A key the frame passed up because it has focus; the app decides which hotkeys may act on it. */
  onFrameKey?: (e: KeyboardEvent) => void;
  /** The Inbox button, when two or more screens wait. */
  inbox?: ReactNode;
  /** Accept recommended was pressed; absent hides the button. */
  onAccept?: () => void;
};

export type ScreenNav = { index: number; total: number; onBack?: () => void; onForward?: () => void };

/** ‹ screen 2 of 5 › */
export function ScreenSteps({ nav }: { nav: ScreenNav }) {
  const hotkeys = useAppHotkeys();
  return (
    <span className="steps">
      <button aria-label="Previous screen" title="Step back to the previous screen" disabled={!nav.onBack} onClick={nav.onBack}>
        ‹
        <Kbd hotkey={hotkeys["screen.back.arrow"]} />
      </button>
      <span>
        screen {nav.index} of {nav.total}
      </span>
      <button aria-label="Next screen" title="Step forward to the next screen" disabled={!nav.onForward} onClick={nav.onForward}>
        <Kbd hotkey={hotkeys["screen.forward.arrow"]} />›
      </button>
    </span>
  );
}

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** The screen pane: header, cross-origin frame, footer summary and Send (pick A layout, pick B comments). */
export const ScreenPane = forwardRef<ScreenPaneHandle, Props>(function ScreenPane({ screen, sent, disabled, onSend, onEvent, onSelection, nav, preview, hidden, draftKey, onCompare, onLive, onSurfaces, onMaximize, maximized, onFrameKey, inbox, onAccept }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const hotkeys = useAppHotkeys();
  // Read through a ref: the handler changes every render, the message listener should not.
  const frameKey = useRef(onFrameKey);
  frameKey.current = onFrameKey;
  const last = useRef<ScreenState>(EMPTY);
  /** The input as the screen came up (or as Claude carried it over): dirty means it changed since. */
  const baseline = useRef<string | null>(null);
  /** The next state report answers a carry-over restore: it is the baseline, not the user's work. */
  const echo = useRef(false);
  const waiters = useRef<((s: Collected) => void)[]>([]);
  const [summary, setSummary] = useState("Nothing picked yet");
  const [commentMode, setCommentMode] = useState(false);
  const [drawMode, setDrawMode] = useState(false);
  const [editMode, setEditMode] = useState(false);
  /** The screen's design tokens, as the frame last reported them. */
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [tokensOpen, setTokensOpen] = useState(false);
  /** Viewport preset (null: fit the pane) and theme; they stay as set from one screen to the next. */
  const [viewWidth, setViewWidth] = useState<number | null>(null);
  const [dark, setDark] = useState(false);
  /** The frame's zoom in this pane (CSS zoom on the iframe); it lays out at the stage width / zoom. */
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  /** The frame offers Accept recommended (a recommendation, and no required field, rank or slider). */
  const [acceptable, setAcceptable] = useState(false);
  /** The screen marks text `data-editable`: the frame says so once it is loaded. */
  const [editable, setEditable] = useState(false);
  /** The Draw mode tool; kept when Draw mode ends, as the frame keeps it. */
  const [drawTool, setDrawTool] = useState<DrawTool>("box");
  /** Decide now (the default), defer the decision, or ask someone else to make it. */
  const [verdict, setVerdict] = useState<Verdict>("decide");
  const [note, setNote] = useState("");
  /** No state from this frame yet: its first report is where saved picks go back in. */
  const fresh = useRef(true);
  const draft = useRef(draftKey);
  draft.current = preview || sent ? undefined : draftKey;
  const noteRef = useRef(note);
  noteRef.current = note;
  const carry = useRef(screen.carry);
  carry.current = screen.carry;
  /** The earlier version whose picks were put back on this screen, for the header. */
  const [carriedFrom, setCarriedFrom] = useState<string | null>(null);

  useEffect(() => {
    fresh.current = true;
    baseline.current = null;
    echo.current = false;
    setCarriedFrom(null);
    last.current = EMPTY;
    setSummary("Nothing picked yet");
    setCommentMode(false);
    setDrawMode(false);
    setEditMode(false);
    setEditable(false);
    setAcceptable(false);
    setTokens([]);
    setTokensOpen(false);
    setDrawTool("box");
    setVerdict("decide");
    setNote("");
  }, [screen.id]);

  // Claude updated the open screen in place (update_screen): the frame reloads, and its first report
  // puts the saved picks back, as after a page reload.
  const rev = screen.rev ?? 0;
  useEffect(() => {
    if (rev) fresh.current = true;
  }, [rev]);

  const post = (m: ParentMsg) => frame.current?.contentWindow?.postMessage(m, screenOrigin(screen.url));

  useEffect(() => {
    if (draft.current && !fresh.current) saveScreenDraft(draft.current, { state: last.current, note });
  }, [note]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = screenMessage(e, frame.current?.contentWindow);
      if (!m) return;
      if (m.type === "state" || m.type === "collected") {
        last.current = m.state;
        setSummary(m.summary);
        if (m.type === "state" && (baseline.current === null || echo.current)) {
          baseline.current = inputSig(m.state);
          echo.current = false;
        }
        const key = draft.current;
        if (key && m.type === "state") {
          const fresh0 = fresh.current;
          const saved = fresh0 ? loadScreenDraft(key) : null;
          fresh.current = false;
          const from = carry.current?.from;
          if (saved) {
            // The frame answers with a state report of its own, which is saved then.
            post({ vc: "parent", type: "restore", state: saved.state, ...(from ? { from } : {}) });
            last.current = saved.state;
            if (saved.note) setNote(saved.note);
            if (from && saved.state.comments.some((c) => c.carried)) setCarriedFrom(from);
          } else if (fresh0 && carry.current) {
            // A new version of a screen: it starts from what the user sent on the earlier one.
            const state: ScreenState = { ...carry.current.state };
            echo.current = true;
            post({ vc: "parent", type: "restore", state, from: carry.current.from, carried: true });
            last.current = state;
            setCarriedFrom(carry.current.from);
          } else saveScreenDraft(key, { state: m.state, note: noteRef.current });
        }
        if (m.type === "collected") for (const w of waiters.current.splice(0)) w(typeof m.combined === "string" ? { ...m.state, combined: m.combined } : m.state);
      } else if (m.type === "comment-mode") setCommentMode(m.on);
      else if (m.type === "draw-mode") {
        setDrawMode(m.on === true);
        if ((DRAW_TOOLS as readonly unknown[]).includes(m.tool)) setDrawTool(m.tool!);
      }
      else if (m.type === "tokens") {
        if (Array.isArray(m.tokens)) setTokens(m.tokens.filter((t) => t && typeof t.name === "string" && typeof t.value === "string" && typeof t.initial === "string").slice(0, 50));
      } else if (m.type === "edit-mode") {
        setEditMode(m.on === true);
        if (typeof m.available === "boolean") setEditable(m.available);
        if (m.on) {
          setCommentMode(false);
          setDrawMode(false);
        }
      } else if (m.type === "accept") {
        setAcceptable(m.available === true);
      } else if (m.type === "key") {
        const ev = frameKeyEvent(m);
        if (ev) frameKey.current?.(ev);
      } else if (m.type === "event") {
        if (!preview) onEvent(m.event);
      }
      else if (m.type === "selection") {
        const r = m.rect;
        const box = frame.current?.getBoundingClientRect();
        if (typeof m.text !== "string" || !m.text || !r || !box || ![r.x, r.y, r.w, r.h].every(num)) return onSelection?.(null);
        const z = zoomRef.current;
        onSelection?.({ text: m.text.slice(0, QUOTE_MAX), x: box.left + (r.x + r.w / 2) * z, y: box.top + r.y * z, source: "screen", file: screen.file });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onEvent, onSelection, screen.file, preview]);


  useImperativeHandle(ref, () => ({
    collect: () =>
      new Promise<Collected>((resolve) => {
        const timer = setTimeout(() => {
          waiters.current = waiters.current.filter((w) => w !== done);
          resolve(last.current);
        }, 1500);
        const done = (s: Collected) => {
          clearTimeout(timer);
          resolve(s);
        };
        waiters.current.push(done);
        post({ vc: "parent", type: "collect" });
      }),
    note: () => note.trim(),
    verdict: () => verdict,
    dirty: () => Boolean(note.trim()) || (baseline.current !== null && inputSig(last.current) !== baseline.current),
    accept: () =>
      acceptable
        ? new Promise<Collected | null>((resolve) => {
            const timer = setTimeout(() => {
              waiters.current = waiters.current.filter((w) => w !== done);
              resolve(null);
            }, 1500);
            const done = (s: Collected) => {
              clearTimeout(timer);
              resolve(s.acceptedDefault ? s : null);
            };
            waiters.current.push(done);
            post({ vc: "parent", type: "accept-recommended" });
          })
        : Promise.resolve(null),
  }));

  const toggleComments = () => {
    const on = !commentMode;
    setCommentMode(on);
    if (on) {
      setDrawMode(false);
      setEditMode(false);
    }
    post({ vc: "parent", type: "comment-mode", on });
  };
  const toggleDraw = () => {
    const on = !drawMode;
    setDrawMode(on);
    if (on) {
      setCommentMode(false);
      setEditMode(false);
    }
    post({ vc: "parent", type: "draw-mode", on, tool: drawTool });
  };
  const postView = (width = viewWidth, isDark = dark) => post({ vc: "parent", type: "view", width, dark: isDark });
  // The frame hears the view when it loads (onLoad) and on every change here.
  useEffect(() => postView(), [viewWidth, dark]);
  const setToken = (name: string, value: string | null) => post({ vc: "parent", type: "set-token", name, value });

  const toggleEdit = () => {
    const on = !editMode;
    setEditMode(on);
    if (on) {
      setCommentMode(false);
      setDrawMode(false);
    }
    post({ vc: "parent", type: "edit-mode", on });
  };
  const pickTool = (tool: DrawTool) => {
    setDrawTool(tool);
    post({ vc: "parent", type: "draw-mode", on: true, tool });
  };
  // The frame handles these keys itself (src/runtime/index.ts), so they are labels here, not app hotkeys.
  const TOOL_BUTTONS: { tool: DrawTool; label: string; key: Hotkey; title: string }[] = [
    { tool: "box", label: "▭ Box", key: "B", title: "Drag a box over an area" },
    { tool: "pen", label: "〰 Pen", key: "W", title: "Draw freehand: circle or underline something; strokes share one note until you type it" },
    { tool: "arrow", label: "↗ Arrow", key: "A", title: "Drag from one thing to another; Claude reads it as from → to" },
  ];

  return (
    <div className={preview ? "pane preview" : sent ? "pane sent" : "pane"} hidden={hidden}>
      <div className="pane-h">
        <span className="pane-file">{screen.file}</span>
        <span className="row pane-actions" style={{ alignItems: "center", gap: 10 }}>
          {!sent && !preview && (
            <button className={commentMode ? "mode-on" : "mode-off"} onClick={toggleComments}>
              {commentMode ? "✎ Comment mode on" : "✎ Comment"}
              <Kbd hotkey="C" />
            </button>
          )}
          {!sent && !preview && (
            <button
              className={drawMode ? "mode-on" : "mode-off"}
              title="Drag a box over any area and say what is wrong with it; Claude gets the note and a cropped image of the area"
              onClick={toggleDraw}
            >
              {drawMode ? "▭ Drawing (Esc to stop)" : "▭ Draw"}
              <Kbd hotkey="D" />
            </button>
          )}
          {!sent && !preview && editable && (
            <button
              className={editMode ? "mode-on" : "mode-off"}
              title="Change the text Claude marked editable, in place; Claude gets the exact words"
              onClick={toggleEdit}
            >
              {editMode ? "✏ Editing (Esc to stop)" : "✏ Edit"}
              <Kbd hotkey="E" />
            </button>
          )}
          {!preview && inbox}
          {carriedFrom && !preview && !sent && (
            <span className="carried" title="Your picks and comments on the earlier version were put back here; change or remove what no longer applies">
              ↳ from {carriedFrom}
            </span>
          )}
          {onCompare && (
            <button className="mode-off" title="Compare this screen with an earlier one" onClick={onCompare}>
              ⇆ Compare
            </button>
          )}
          {onLive && (
            <button className="mode-off" title="Your running app, to use and leave notes on" onClick={onLive}>
              ● Live
              <Kbd hotkey={LIVE_KEY} />
            </button>
          )}
          {onSurfaces && (
            <button className="mode-off" title="The surfaces Claude showed (experimental)" onClick={onSurfaces}>
              ◧ Surfaces
            </button>
          )}
          {onMaximize && (
            <button
              className={maximized ? "mode-on" : "mode-off"}
              aria-pressed={Boolean(maximized)}
              title={maximized ? "Bring the chat back (F or Esc)" : "Hide the chat so the screen fills the window"}
              onClick={onMaximize}
            >
              {maximized ? "⤡ Restore" : "⤢ Maximize"}
              <Kbd hotkey={hotkeys["layout.maximize"]} />
            </button>
          )}
          {nav ? (
            <ScreenSteps nav={nav} />
          ) : (
            <span>
              screen {screen.index} of {screen.total}
            </span>
          )}
        </span>
      </div>
      {!preview && (
        <div className="pane-view" role="toolbar" aria-label="View">
          {!sent && !preview && drawMode && (
            <span className="row draw-tools" role="radiogroup" aria-label="Drawing tool" style={{ gap: 4 }}>
              {TOOL_BUTTONS.map((b) => (
                <button key={b.tool} role="radio" aria-checked={drawTool === b.tool} className={drawTool === b.tool ? "mode-on" : "mode-off"} title={b.title} onClick={() => pickTool(b.tool)}>
                  {b.label}
                  <Kbd hotkey={b.key} />
                </button>
              ))}
              <span style={{ color: "#6e6e73", fontSize: 11, textTransform: "none", letterSpacing: 0 }} title="Z takes back the last stroke or arrow">Z undo</span>
            </span>
          )}
          <span className="spacer" />
          <span className="row view-widths" role="radiogroup" aria-label="Viewport width">
            {VIEWPORTS.map((w) => (
              <button key={String(w)} role="radio" aria-checked={viewWidth === w} className={viewWidth === w ? "mode-on" : "mode-off"} title={w ? `Show the screen ${w} px wide` : "Fit the screen to the pane"} onClick={() => setViewWidth(w)}>
                {w ? `${w}` : "Fit"}
              </button>
            ))}
          </span>
          <ZoomControl zoom={zoom} onZoom={setZoom} />
          <button className={dark ? "mode-on" : "mode-off"} aria-pressed={dark} title="Look at the screen with its dark theme (the vc-theme-dark class)" onClick={() => setDark(!dark)}>
            ☾ Dark
          </button>
          {tokens.length > 0 && !sent && (
            <button className={tokensOpen ? "mode-on" : "mode-off"} aria-expanded={tokensOpen} title="Change the screen's colours, sizes and fonts live" onClick={() => setTokensOpen(!tokensOpen)}>
              ◆ Tokens{tokens.some((t) => t.value !== t.initial) ? ` · ${tokens.filter((t) => t.value !== t.initial).length}` : ""}
            </button>
          )}
          {tokensOpen && tokens.length > 0 && !sent && <TokensPanel tokens={tokens} onSet={setToken} onClose={() => setTokensOpen(false)} />}
        </div>
      )}
      <div className={viewWidth ? "frame-stage fixed" : "frame-stage"}>
        <iframe
          ref={frame}
          key={`${screen.id}:${rev}`}
          className="screen-frame"
          title={screen.file}
          src={screen.url}
          style={{ ...(viewWidth ? { width: viewWidth, flex: "none" } : {}), ...(zoom !== 1 ? { zoom } : {}) }}
          onLoad={() => postView()}
        />
      </div>
      <div className="sfoot">
        <span>{preview ? "Earlier screen · read-only, nothing here reaches Claude" : summary}</span>
        {preview ? (
          <button className="send" onClick={preview.onExit}>
            {preview.exitLabel}
          </button>
        ) : sent ? (
          <span className="sent-note" role="status">
            {sent.busy && (
              <span className="dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            )}
            {sent.busy ? "Sent · Claude is working…" : "Sent to Claude"}
          </span>
        ) : (
          <>
            <input
              className="screen-note"
              aria-label="Message for the whole screen"
              placeholder={verdict === "delegate" ? "Who should decide, and what they need to know…" : verdict === "defer" ? "Why wait, and until when…" : "Optional message about the whole screen…"}
              value={note}
              maxLength={CAPS.message}
              disabled={disabled}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && !disabled) {
                  e.preventDefault();
                  onSend();
                }
              }}
            />
            <select
              className="verdict"
              aria-label="Your answer"
              title="Decide now, or tell Claude to leave this open"
              value={verdict}
              disabled={disabled}
              onChange={(e) => setVerdict(e.target.value as Verdict)}
            >
              <option value="decide">Decide</option>
              <option value="defer">Defer</option>
              <option value="delegate">Ask someone else</option>
            </select>
            {acceptable && onAccept && verdict === "decide" && (
              <button className="accept" title="Pick what Claude recommended and send it as is" onClick={onAccept} disabled={disabled}>
                Accept recommended
                <Kbd hotkey={ACCEPT_KEY} />
              </button>
            )}
            <button className="send" onClick={onSend} disabled={disabled}>
              Send to Claude
              <Kbd hotkey={hotkeys["screen.send"]} />
            </button>
          </>
        )}
      </div>
    </div>
  );
});
