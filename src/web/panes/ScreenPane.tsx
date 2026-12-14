import { useAppHotkeys } from "@tanstack/react-hotkeys";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { Kbd } from "../chrome/Hotkeys";
import { DrawTools, type DrawToolSpec } from "./DrawTools";
import { TokensPanel } from "./TokensPanel";
import { isOptionsLayout, OptionsLayouts, saveOptionsLayout, savedOptionsLayout, ViewWidths, ZoomControl, type OptionsLayout } from "./ZoomControl";
import { LIVE_KEY } from "./LivePane";
import { CAPS, type ScreenCard, type Verdict } from "../../shared/protocol";
import { DRAW_TOOLS, QUOTE_MAX, type TokenInfo, frameKeyEvent, screenMessage, screenOrigin, type DrawTool, type ParentMsg, type ScreenState } from "../../shared/frame-protocol";
import type { QuoteSelection } from "../chat/Quote";
import { loadScreenDraft, saveScreenDraft } from "../state/screen-draft";
import { PHONE_QUERY, useMediaQuery } from "../state/useMediaQuery";
import { pad, topicOf } from "../state/screen-topics";
import { SHEET_KEY } from "../chrome/pane-keys";
import { ContactStrip, type ScreenBrowse } from "./ContactStrip";
import { ContactSheet, sheetTitle } from "./ContactSheet";
import { ScreenFinder } from "./ScreenFinder";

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

const NOTE_PLACEHOLDERS: Record<Verdict, string> = {
  decide: "Optional message about the whole screen…",
  defer: "Why wait, and until when…",
  delegate: "Who should decide, and what they need to know…",
};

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

export type ScreenNav = {
  /** The shown screen's topic, from 1, among `total` topics: what ‹ › step through. */
  index: number;
  total: number;
  onBack?: () => void;
  onForward?: () => void;
  /** Topics and the strip, sheet and finder state; absent where they are not offered. */
  browse?: ScreenBrowse;
};

/** ‹ 01 / 05 › (‹ 01/05 › on the phone): steps topics, not screens. */
export function ScreenSteps({ nav }: { nav: ScreenNav }) {
  const hotkeys = useAppHotkeys();
  const phone = useMediaQuery(PHONE_QUERY);
  return (
    <span className="steps">
      <button aria-label="Previous topic" title="Step back to the previous topic" disabled={!nav.onBack} onClick={nav.onBack}>
        ‹
        <Kbd hotkey={hotkeys["screen.back.arrow"]} />
      </button>
      <span className="steps-count" title={`Topic ${nav.index} of ${nav.total}`}>
        {pad(nav.index)}
        {phone ? "/" : " / "}
        {pad(nav.total)}
      </span>
      <button aria-label="Next topic" title="Step forward to the next topic" disabled={!nav.onForward} onClick={nav.onForward}>
        <Kbd hotkey={hotkeys["screen.forward.arrow"]} />›
      </button>
    </span>
  );
}

/**
 * The caption on the stage's top edge: `01 / 05 ▴ · header-styles · v3 of 3`. The number is the
 * topic's, as in the steps, strip and finder; with `strip` it is a button that opens and closes the strip.
 * `carried` names the earlier version whose picks came back (`↳ from header-styles-v2.html`).
 */
export function FrameCaption({ index, total, name, version, versions, strip, carried }: { index: number; total: number; name?: string; version?: number; versions?: number; strip?: { open: boolean; onToggle: () => void }; carried?: string }) {
  const no = `${pad(index)} / ${pad(total)}`;
  return (
    <span className="frame-cap">
      {strip ? (
        <button className="frame-no" aria-expanded={strip.open} aria-label={`Topic ${index} of ${total}: ${strip.open ? "hide" : "show"} the strip`} title={strip.open ? "Hide the strip" : "Show every topic in a strip"} onClick={strip.onToggle}>
          {no} {strip.open ? "▴" : "▾"}
        </button>
      ) : (
        <span className="frame-no" title={`Topic ${index} of ${total}`}>
          {no}
        </span>
      )}
      {name && (
        <span className="frame-topic">
          · {name}
          {versions && versions > 1 ? ` · v${version} of ${versions}` : ""}
        </span>
      )}
      {carried && (
        <span className="carried" title="Your picks and comments on the earlier version were put back here; change or remove what no longer applies">
          ↳ from {carried}
        </span>
      )}
    </span>
  );
}

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** The screen pane: header, cross-origin frame, footer summary and Send (pick A layout, pick B comments). */
export const ScreenPane = forwardRef<ScreenPaneHandle, Props>(function ScreenPane({ screen, sent, disabled, onSend, onEvent, onSelection, nav, preview, hidden, draftKey, onCompare, onLive, onSurfaces, onMaximize, maximized, onFrameKey, inbox, onAccept }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const hotkeys = useAppHotkeys();
  /** Below 768px: no view bar (the page is pinch-zoomed), Dark joins the mode row, the footer stacks. */
  const phone = useMediaQuery(PHONE_QUERY);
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
  /** Viewport preset (null: fit the pane) and theme; they stay as set from one screen to the next. */
  const [viewWidth, setViewWidth] = useState<number | null>(null);
  const [dark, setDark] = useState(false);
  /**
   * Options one per row, or side by side (each `.options` as a grid of columns), reflowed or scaled.
   * Each screen opens in the layout it asks for (`data-layout`), else the one the user last picked.
   */
  const [layout, setLayout] = useState<OptionsLayout>(savedOptionsLayout);
  /** This screen's own layout request was taken: a reload in place (update_screen) does not undo the user's switch. */
  const askedTaken = useRef(false);
  const pickLayout = (l: OptionsLayout) => {
    setLayout(l);
    saveOptionsLayout(l);
  };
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
    setDrawTool("box");
    setVerdict("decide");
    setNote("");
    setLayout(savedOptionsLayout());
    askedTaken.current = false;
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
      const m = screenMessage(e, frame.current?.contentWindow, screenOrigin(screen.url));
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
      } else if (m.type === "tokens") {
        if (Array.isArray(m.tokens)) setTokens(m.tokens.filter((t) => t && typeof t.name === "string" && typeof t.value === "string" && typeof t.initial === "string").slice(0, 50));
      } else if (m.type === "edit-mode") {
        setEditMode(m.on === true);
        if (typeof m.available === "boolean") setEditable(m.available);
        if (m.on) {
          setCommentMode(false);
          setDrawMode(false);
        }
      } else if (m.type === "layout") {
        if (!askedTaken.current && isOptionsLayout(m.layout)) setLayout(m.layout);
        askedTaken.current = true;
      } else if (m.type === "accept") {
        setAcceptable(m.available === true);
      } else if (m.type === "key") {
        const ev = frameKeyEvent(m);
        if (ev) frameKey.current?.(ev);
      } else if (m.type === "event") {
        if (!preview) onEvent(m.event);
      } else if (m.type === "selection") {
        const r = m.rect;
        const box = frame.current?.getBoundingClientRect();
        if (typeof m.text !== "string" || !m.text || !r || !box || ![r.x, r.y, r.w, r.h].every(num)) return onSelection?.(null);
        const z = zoomRef.current;
        onSelection?.({ text: m.text.slice(0, QUOTE_MAX), x: box.left + (r.x + r.w / 2) * z, y: box.top + r.y * z, source: "screen", file: screen.file });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onEvent, onSelection, screen.file, screen.url, preview]);

  /** Asks the frame for its state and waits for the answer; `onTimeout` (read when the wait ends) stands in when it stays silent. */
  const ask = <T,>(message: ParentMsg, pick: (s: Collected) => T, onTimeout: () => T) =>
    new Promise<T>((resolve) => {
      const timer = setTimeout(() => {
        waiters.current = waiters.current.filter((w) => w !== done);
        resolve(onTimeout());
      }, 1500);
      const done = (s: Collected) => {
        clearTimeout(timer);
        resolve(pick(s));
      };
      waiters.current.push(done);
      post(message);
    });

  useImperativeHandle(ref, () => ({
    collect: () => ask({ vc: "parent", type: "collect" }, (s) => s, () => last.current),
    note: () => note.trim(),
    verdict: () => verdict,
    dirty: () => Boolean(note.trim()) || (baseline.current !== null && inputSig(last.current) !== baseline.current),
    accept: () => (acceptable ? ask<Collected | null>({ vc: "parent", type: "accept-recommended" }, (s) => (s.acceptedDefault ? s : null), () => null) : Promise.resolve(null)),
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
  const postView = () => post({ vc: "parent", type: "view", width: viewWidth, dark, ...(layout !== "rows" ? { layout } : {}) });
  // The frame hears the view when it loads (onLoad) and on every change here.
  useEffect(() => postView(), [viewWidth, dark, layout]);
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
  const TOOL_BUTTONS: DrawToolSpec[] = [
    { tool: "box", label: "▭ Box", key: "B", title: "Drag a box over an area" },
    { tool: "pen", label: "〰 Pen", key: "W", title: "Draw freehand: circle or underline something; strokes share one note until you type it" },
    { tool: "arrow", label: "↗ Arrow", key: "A", title: "Drag from one thing to another; Claude reads it as from → to" },
  ];

  const steps = nav ? (
    <ScreenSteps nav={nav} />
  ) : (
    <span>
      screen {screen.index} of {screen.total}
    </span>
  );
  const darkButton = (
    <button className={dark ? "mode-on" : "mode-off"} aria-pressed={dark} title="Look at the screen with its dark theme (the vc-theme-dark class)" onClick={() => setDark(!dark)}>
      ☾ Dark
    </button>
  );
  const maximizeButton = onMaximize && (
    <button
      className={maximized ? "mode-on" : "mode-off"}
      aria-pressed={Boolean(maximized)}
      title={maximized ? "Bring the chat back" : "Hide the chat so the screen fills the window"}
      onClick={onMaximize}
    >
      {maximized ? "⤡ Restore" : "⤢ Maximize"}
      <Kbd hotkey={hotkeys["layout.maximize"]} />
    </button>
  );
  const browse = nav?.browse;
  const found = browse ? topicOf(browse.topics, screen.id) : null;
  const sheet = browse?.sheetOpen === true;
  // One finder: a pane kept mounted out of view (a screen previewed over it) leaves it to the pane in view.
  const goTo = browse && !hidden ? <ScreenFinder browse={browse} /> : null;
  const paneClass = [preview ? "pane preview" : sent ? "pane sent" : "pane", sheet ? "sheet-open" : ""].filter(Boolean).join(" ");

  return (
    <div className={paneClass} hidden={hidden}>
      <div className="pane-h">
        <span className="pane-file">{sheet && browse ? sheetTitle(browse, phone) : screen.file}</span>
        {phone && !sheet && steps}
        {sheet && browse ? (
          <span className="row pane-actions">
            {goTo}
            <button className="mode-on" aria-pressed="true" title="Shrink the sheet back to the strip" onClick={() => browse.onSheet(false)}>
              ⊟ Strip
              <Kbd hotkey={SHEET_KEY} />
            </button>
            {maximizeButton}
          </span>
        ) : (
        <span className="row pane-actions">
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
              {drawMode ? "▭ Drawing" : "▭ Draw"}
              <Kbd hotkey={drawMode ? "Escape" : "D"} />
            </button>
          )}
          {!sent && !preview && editable && (
            <button
              className={editMode ? "mode-on" : "mode-off"}
              title="Change the text Claude marked editable, in place; Claude gets the exact words"
              onClick={toggleEdit}
            >
              {editMode ? "✏ Editing" : "✏ Edit"}
              <Kbd hotkey={editMode ? "Escape" : "E"} />
            </button>
          )}
          {!preview && inbox}
          {phone && goTo}
          {onCompare && (
            <button className="mode-off" title="Compare this screen with an earlier one" onClick={onCompare}>
              ⇆ Compare
            </button>
          )}
          {!phone && goTo}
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
          {maximizeButton}
          {phone && !preview && darkButton}
          {!phone && steps}
        </span>
        )}
      </div>
      {browse?.stripOpen && !sheet && <ContactStrip browse={browse} current={screen.id} />}
      {sheet && browse && <ContactSheet browse={browse} current={screen.id} />}
      {!preview && (!phone || (drawMode && !sent)) && (
        <Toolbar className="pane-view" aria-label="View">
          {!sent && drawMode && (
            <DrawTools tools={TOOL_BUTTONS} value={drawTool} onPick={pickTool}>
              <span className="draw-undo" title="Z takes back the last stroke or arrow">Z undo</span>
            </DrawTools>
          )}
          {!phone && (
            <>
              <span className="spacer" />
              <OptionsLayouts layout={layout} onLayout={pickLayout} />
              <ViewWidths width={viewWidth} onWidth={setViewWidth} what="screen" />
              <ZoomControl zoom={zoom} onZoom={setZoom} />
              <ToolbarButton className={dark ? "mode-on" : "mode-off"} aria-pressed={dark} title="Look at the screen with its dark theme (the vc-theme-dark class)" onClick={() => setDark(!dark)}>
                ☾ Dark
              </ToolbarButton>
              {tokens.length > 0 && !sent && <TokensPanel tokens={tokens} onSet={setToken} />}
            </>
          )}
        </Toolbar>
      )}
      <div className={viewWidth ? "frame-stage fixed" : "frame-stage"}>
        <FrameCaption
          index={nav?.index ?? screen.index}
          total={nav?.total ?? screen.total}
          name={found?.topic.name}
          version={found?.version}
          versions={found?.topic.versions.length}
          strip={browse ? { open: browse.stripOpen, onToggle: () => browse.onStrip(!browse.stripOpen) } : undefined}
          carried={carriedFrom && !preview && !sent ? carriedFrom : undefined}
        />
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
              placeholder={NOTE_PLACEHOLDERS[verdict]}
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
              <button
                className="accept"
                aria-label={phone ? "Accept recommended" : undefined}
                title="Pick what Claude recommended and send it as is"
                onClick={onAccept}
                disabled={disabled}
              >
                {phone ? "Accept rec." : "Accept recommended"}
                <Kbd hotkey={ACCEPT_KEY} />
              </button>
            )}
            <button className="send" aria-label={phone ? "Send to Claude" : undefined} onClick={onSend} disabled={disabled}>
              {phone ? "Send" : "Send to Claude"}
              <Kbd hotkey={hotkeys["screen.send"]} />
            </button>
          </>
        )}
      </div>
    </div>
  );
});
