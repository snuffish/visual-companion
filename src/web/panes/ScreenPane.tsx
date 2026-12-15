import { useAppHotkeys } from "@tanstack/react-hotkeys";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";
import { Kbd } from "../chrome/Hotkeys";
import { DrawTools, type DrawToolSpec } from "./DrawTools";
import { TokensPanel } from "./TokensPanel";
import { isOptionsLayout, OptionsLayouts, saveOptionsLayout, savedOptionsLayout, step as stepZoom, ViewWidths, ZoomControl, type OptionsLayout } from "./ZoomControl";
import { LIVE_KEY } from "./LivePane";
import { CAPS, type ScreenCard, type Verdict } from "../../shared/protocol";
import { QUOTE_MAX, frameKeyEvent, type DrawTool, type ParentMsg } from "../../shared/frame-protocol";
import type { Collected } from "../../shared/frame-session";
import type { QuoteSelection } from "../chat/Quote";
import { useFrameSession } from "../frame/use-frame-session";
import { screenDraftStore } from "../state/screen-draft";
import { PHONE_QUERY, useMediaQuery } from "../state/useMediaQuery";
import { pad, topicOf } from "../state/screen-topics";
import { SHEET_KEY } from "../chrome/pane-keys";
import { ContactStrip, type ScreenBrowse } from "./ContactStrip";
import { ContactSheet, sheetTitle } from "./ContactSheet";
import { ScreenFinder } from "./ScreenFinder";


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

const NOTE_PLACEHOLDERS: Record<Verdict, string> = {
  decide: "Optional message about the whole screen…",
  defer: "Why wait, and until when…",
  delegate: "Who should decide, and what they need to know…",
};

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
  /** The contract chip, at the toolbar's right end. */
  contract?: ReactNode;
  /** The connection is down: Send waits for it, and the picks are kept. */
  offline?: boolean;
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
export const ScreenPane = forwardRef<ScreenPaneHandle, Props>(function ScreenPane({ screen, sent, disabled, onSend, onEvent, onSelection, nav, preview, hidden, draftKey, onCompare, onLive, onSurfaces, onMaximize, maximized, onFrameKey, inbox, onAccept, contract, offline }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  /** The scrolling stage: a zoomed fixed-width frame is bigger than it, and Space+drag in the frame pans it once the frame's own page has scrolled as far as it goes. */
  const stage = useRef<HTMLDivElement>(null);
  /** Below 1236px the inspector is a chip until it is opened (a container query hides the rest). */
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const hotkeys = useAppHotkeys();
  /** Below 768px: no view bar (the page is pinch-zoomed), Dark joins the mode row, the footer stacks. */
  const phone = useMediaQuery(PHONE_QUERY);
  // Read through a ref: the handler changes every render, the message listener should not.
  const frameKey = useRef(onFrameKey);
  frameKey.current = onFrameKey;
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
  /** Decide now (the default), defer the decision, or ask someone else to make it. */
  const [verdict, setVerdict] = useState<Verdict>("decide");
  /** Set while the screen waits for the user: picks and the note are saved under it and put back after a reload. */
  const drafts = useMemo(() => (draftKey && !preview && !sent ? screenDraftStore(draftKey) : undefined), [draftKey, preview, Boolean(sent)]);

  const { session, snap } = useFrameSession({
    frame,
    url: screen.url,
    drafts,
    carry: screen.carry,
    // What the frame session does not own: the layout it asks for, keys, the click path and selected text.
    onOther: (m) => {
      if (m.type === "layout") {
        if (!askedTaken.current && isOptionsLayout(m.layout)) setLayout(m.layout);
        askedTaken.current = true;
      } else if (m.type === "zoom") {
        if (m.dir === 1 || m.dir === -1) setZoom((z) => stepZoom(z, m.dir) ?? z);
      } else if (m.type === "pan") {
        if (num(m.dx) && num(m.dy)) stage.current?.scrollBy(m.dx, m.dy);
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
    },
  });
  const { summary, commentMode, drawMode, editMode, drawTool, tokens, editable, acceptable, carriedFrom, note, title } = snap;

  useEffect(() => {
    session.reset();
    setVerdict("decide");
    setLayout(savedOptionsLayout());
    askedTaken.current = false;
  }, [screen.id, session]);

  // Claude updated the open screen in place (update_screen): the frame reloads, and its first report
  // puts the saved picks back, as after a page reload.
  const rev = screen.rev ?? 0;
  useEffect(() => {
    if (rev) session.reload();
  }, [rev, session]);

  const post = (m: ParentMsg) => session.post(m);

  useImperativeHandle(ref, () => ({
    collect: () => session.collect(),
    note: () => session.snapshot().note.trim(),
    verdict: () => verdict,
    dirty: () => session.dirty(),
    accept: () => session.accept(),
  }));

  const toggleComments = () => session.toggleMode("comment");
  const toggleDraw = () => session.toggleMode("draw");
  const toggleEdit = () => session.toggleMode("edit");
  const pickTool = (tool: DrawTool) => session.pickTool(tool);
  const postView = () => post({ vc: "parent", type: "view", width: viewWidth, dark, ...(layout !== "rows" ? { layout } : {}) });
  // The frame hears the view when it loads (onLoad) and on every change here.
  useEffect(() => postView(), [viewWidth, dark, layout]);
  const setToken = (name: string, value: string | null) => post({ vc: "parent", type: "set-token", name, value });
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

  if (!phone) {
    const version = found ? ` · v${found.version}` : "";
    const parts = summary.split(" · ").filter(Boolean);
    const drawing = !sent && !preview && drawMode;
    return (
      <div className={paneClass} hidden={hidden}>
        <div className="pane-h pane-toolbar">
          {sheet && browse ? (
            <>
              <span className="pane-file">{sheetTitle(browse, false)}</span>
              <span className="row pane-actions tools">
                {goTo}
                <button className="mode-on" aria-pressed="true" title="Shrink the sheet back to the strip" onClick={() => browse.onSheet(false)}>
                  ⊟ Strip
                  <Kbd hotkey={SHEET_KEY} />
                </button>
              </span>
            </>
          ) : (
            <>
              {steps}
              {title ? (
                <>
                  <span className="pane-title">{title}</span>
                  <span className="pane-file">{screen.file}</span>
                </>
              ) : (
                <span className="pane-title pane-file">{screen.file}</span>
              )}
              <span className="pane-ver">{version}</span>
              <span className="row pane-actions tools">
                {!sent && !preview && (
                  <button className={commentMode ? "mode-on" : "mode-off"} onClick={toggleComments}>
                    {`✎ ${commentMode ? "Comment mode on" : "Comment"}`}
                    <Kbd hotkey="C" />
                  </button>
                )}
                {!sent && !preview && (
                  <button
                    className={drawMode ? "mode-on" : "mode-off"}
                    title="Drag a box over any area and say what is wrong with it; Claude gets the note and a cropped image of the area"
                    onClick={toggleDraw}
                  >
                    {`▭ ${drawMode ? "Drawing" : "Draw"}`}
                    <Kbd hotkey={drawMode ? "Escape" : "D"} />
                  </button>
                )}
                {!sent && !preview && editable && (
                  <button className={editMode ? "mode-on" : "mode-off"} title="Change the text Claude marked editable, in place; Claude gets the exact words" onClick={toggleEdit}>
                    {`✏ ${editMode ? "Editing" : "Edit"}`}
                    <Kbd hotkey={editMode ? "Escape" : "E"} />
                  </button>
                )}
                {goTo}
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
                {!preview && inbox}
                {onSurfaces && (
                  <button className="mode-off" title="The surfaces Claude showed (experimental)" onClick={onSurfaces}>
                    ◧ Surfaces
                  </button>
                )}
              </span>
              {contract}
            </>
          )}
        </div>
        {browse && !sheet && <ContactStrip browse={browse} current={screen.id} />}
        {sheet && browse && <ContactSheet browse={browse} current={screen.id} />}
        {drawing && (
          <Toolbar className="pane-view draw-row" aria-label="Drawing tools">
            <DrawTools tools={TOOL_BUTTONS} value={drawTool} onPick={pickTool}>
              <span className="draw-undo" title="Z takes back the last stroke or arrow">Z undo</span>
            </DrawTools>
          </Toolbar>
        )}
        <div className="stage-wrap">
          <div ref={stage} className={["frame-stage", viewWidth ? "fixed" : "", zoom !== 1 ? "zoomed" : ""].filter(Boolean).join(" ")}>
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
          {!preview && (
            <Toolbar className="pane-view view-pill" aria-label="View">
              <OptionsLayouts layout={layout} onLayout={pickLayout} />
              <ViewWidths width={viewWidth} onWidth={setViewWidth} what="screen" />
              <ZoomControl zoom={zoom} onZoom={setZoom} />
              <ToolbarButton className={dark ? "mode-on" : "mode-off"} aria-pressed={dark} title="Look at the screen with its dark theme (the vc-theme-dark class)" onClick={() => setDark(!dark)}>
                ☾ Dark
              </ToolbarButton>
              {tokens.length > 0 && !sent && <TokensPanel tokens={tokens} onSet={setToken} />}
            </Toolbar>
          )}
          <aside className="inspector sfoot" aria-label="This screen" data-open={inspectorOpen}>
            <button className="insp-chip" aria-expanded={inspectorOpen} title="Show what you picked on this screen, and Send" onClick={() => setInspectorOpen((o) => !o)}>
              This screen · {preview ? "earlier, read-only" : sent ? "sent" : summary}
              {!preview && !sent ? " · Send ›" : ""}
            </button>
            <div className="insp-body">
              <div className="insp-title">This screen</div>
              {preview ? (
                <div className="insp-row">Earlier screen · read-only, nothing here reaches Claude</div>
              ) : (
                <ul className="insp-rows">
                  {parts.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
              {carriedFrom && !preview && !sent && (
                <div className="carried" title="Your picks and comments on the earlier version were put back here; change or remove what no longer applies">
                  ↳ from {carriedFrom}
                </div>
              )}
              {preview ? (
                <div className="send-area">
                  <button className="send" onClick={preview.onExit}>
                    {preview.exitLabel}
                  </button>
                </div>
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
                <div className="send-area">
                  {offline && <div className="insp-row">Send waits for the connection; your picks are kept.</div>}
                  <input
                    className="screen-note"
                    aria-label="Message for the whole screen"
                    placeholder={NOTE_PLACEHOLDERS[verdict]}
                    value={note}
                    maxLength={CAPS.message}
                    disabled={disabled}
                    onChange={(e) => session.setNote(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing && !disabled && !offline) {
                        e.preventDefault();
                        onSend();
                      }
                    }}
                  />
                  <select className="verdict" aria-label="Your answer" title="Decide now, or tell Claude to leave this open" value={verdict} disabled={disabled} onChange={(e) => setVerdict(e.target.value as Verdict)}>
                    <option value="decide">Decide</option>
                    <option value="defer">Defer</option>
                    <option value="delegate">Ask someone else</option>
                  </select>
                  {acceptable && onAccept && verdict === "decide" && (
                    <button className="accept" title="Pick what Claude recommended and send it as is" onClick={onAccept} disabled={disabled || offline}>
                      Accept recommended
                      <Kbd hotkey={ACCEPT_KEY} />
                    </button>
                  )}
                  <button className="send" onClick={onSend} disabled={disabled || offline}>
                    Send to Claude
                    <Kbd hotkey={hotkeys["screen.send"]} />
                  </button>
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>
    );
  }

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
              onChange={(e) => session.setNote(e.target.value)}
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
