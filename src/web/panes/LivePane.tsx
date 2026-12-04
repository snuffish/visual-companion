import { useAppHotkeys, type Hotkey } from "@tanstack/react-hotkeys";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Kbd } from "../chrome/Hotkeys";
import { CAPS, type LiveCard } from "../../shared/protocol";
import { LIVE_MAX_ANNOTATIONS, VIEWPORTS, frameKeyEvent, liveMessage, type DrawTool, type LiveAnnotation, type LiveMode, type LiveParentMsg } from "../../shared/frame-protocol";

/** The pane's key for Live (the pane's hotkey scope, not an app hotkey). */
export const LIVE_KEY = "L";

type Props = {
  live: LiveCard | null;
  /** Opens a URL in the pane (the server checks it: loopback only, never vc's own ports). */
  onOpen: (url: string) => void;
  /** Closes the app: the live port stops forwarding. */
  onCloseApp: () => void;
  /** Leaves the Live pane for the screen (or the empty pane). */
  onExit: () => void;
  exitLabel: string;
  /** Send to Claude: the queued notes and the footer's note. */
  onSend: (annotations: LiveAnnotation[], note: string) => void;
  /** Bumped when the server took the last Send: the queue empties. */
  sentSignal: number;
  disabled: boolean;
  onFrameKey?: (e: KeyboardEvent) => void;
  onMaximize?: () => void;
  maximized?: boolean;
  /** Set to the pane's Send while it is mounted, for the app's Send hotkey. */
  sendRef?: { current: (() => void) | null };
};

/** The page the frame shows, as the app's own URL: the live port's origin swapped for the app's. */
export function appUrl(frameUrl: string, live: LiveCard): string {
  try {
    const u = new URL(frameUrl);
    if (u.origin !== new URL(live.url).origin) return frameUrl;
    return live.origin + u.pathname + u.search + u.hash;
  } catch {
    return frameUrl;
  }
}

const KIND = { comment: "✎", draw: "▭", pick: "⌖" } as const;

/** One line for a queued note: what it is on, and what the user wrote. */
export function annotationLabel(a: LiveAnnotation): string {
  const el = a.kind === "draw" ? a.elements[0] : a.element;
  const what = el ? (el.text ? `“${el.text.length > 40 ? el.text.slice(0, 39) + "…" : el.text}”` : el.selector.split(" > ").at(-1)!) : "an area";
  return a.note.trim() ? `${what}: ${a.note.trim()}` : what;
}

/**
 * Notes queue per load of the frame: a page that navigates or reloads starts a new load, and the
 * notes of earlier loads stay in the queue until Send (or their ×).
 */
export type Queue = { order: string[]; byLoad: Record<string, LiveAnnotation[]>; current: string | null };
export const EMPTY_QUEUE: Queue = { order: [], byLoad: {}, current: null };

export function queueItems(q: Queue): { load: string; item: LiveAnnotation }[] {
  return q.order.flatMap((load) => (q.byLoad[load] ?? []).map((item) => ({ load, item })));
}

export function setLoad(q: Queue, load: string, items: LiveAnnotation[]): Queue {
  return { order: q.order.includes(load) ? q.order : [...q.order, load], byLoad: { ...q.byLoad, [load]: items }, current: load };
}

const MODES: { mode: LiveMode; label: string; on: string; key: Hotkey; title: string }[] = [
  { mode: "comment", label: "✎ Comment", on: "✎ Commenting (Esc to stop)", key: "C", title: "Click any element of your app and say what to change" },
  { mode: "draw", label: "▭ Draw", on: "▭ Drawing (Esc to stop)", key: "D", title: "Drag a box over an area, or draw with the pen and arrows; Claude gets a cropped image" },
  { mode: "pick", label: "⌖ Pick", on: "⌖ Picking (Esc to stop)", key: "P", title: "Click elements to point Claude at them; Shift-click adds more" },
];
// The frame handles these keys itself (src/runtime/live.ts), so they are labels here, not app hotkeys.
const TOOLS: { tool: DrawTool; label: string; key: Hotkey }[] = [
  { tool: "box", label: "▭ Box", key: "B" },
  { tool: "pen", label: "〰 Pen", key: "W" },
  { tool: "arrow", label: "↗ Arrow", key: "A" },
];

/** The Live pane: the user's running app, framed through vc's live port, with Comment, Draw and Pick. */
export function LivePane({ live, onOpen, onCloseApp, onExit, exitLabel, onSend, sentSignal, disabled, onFrameKey, onMaximize, maximized, sendRef }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const hotkeys = useAppHotkeys();
  const frameKey = useRef(onFrameKey);
  frameKey.current = onFrameKey;
  const [typed, setTyped] = useState(live?.target ?? "");
  /** The page the frame is on now (the app's URL), from the runtime's ready message. */
  const [page, setPage] = useState<{ url: string; frameUrl: string; title: string } | null>(null);
  const [viewWidth, setViewWidth] = useState<number | null>(null);
  const [dark, setDark] = useState(false);
  const [mode, setMode] = useState<LiveMode | null>(null);
  const [tool, setTool] = useState<DrawTool>("box");
  const [queue, setQueue] = useState<Queue>(EMPTY_QUEUE);
  const [note, setNote] = useState("");
  const liveOrigin = live ? new URL(live.url).origin : null;
  const items = queueItems(queue);

  useEffect(() => {
    setTyped(live?.target ?? "");
    setPage(null);
    setMode(null);
  }, [live?.rev, live?.target]);
  // Another app: the notes on the last one no longer apply.
  useEffect(() => setQueue(EMPTY_QUEUE), [live?.origin]);

  const post = (m: LiveParentMsg) => {
    if (liveOrigin) frame.current?.contentWindow?.postMessage(m, liveOrigin);
  };
  const postView = () => post({ vc: "parent", type: "view", width: viewWidth, dark });
  useEffect(() => postView(), [viewWidth, dark]);

  // The server took the notes: empty the queue and the frame's pins.
  const firstSignal = useRef(sentSignal);
  useEffect(() => {
    if (sentSignal === firstSignal.current) return;
    setQueue((q) => ({ ...EMPTY_QUEUE, current: q.current }));
    setNote("");
    post({ vc: "parent", type: "live-clear" });
  }, [sentSignal]);

  useEffect(() => {
    if (!live || !liveOrigin) return;
    const onMessage = (e: MessageEvent) => {
      const m = liveMessage(e, frame.current?.contentWindow, liveOrigin);
      if (!m) return;
      if (m.type === "ready") {
        setPage({ url: appUrl(m.url, live), frameUrl: m.url, title: m.title });
        // A new page in the frame starts with the pane's view and tool.
        postView();
        if (mode) post({ vc: "parent", type: "live-mode", mode, tool });
      } else if (m.type === "annotations") {
        setQueue((q) => setLoad(q, m.load, m.items));
      } else if (m.type === "mode") {
        setMode(m.mode);
        if (m.tool) setTool(m.tool);
      } else if (m.type === "key") {
        const ev = frameKeyEvent(m);
        if (ev) frameKey.current?.(ev);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [live, liveOrigin, viewWidth, dark, mode, tool]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const url = typed.trim();
    if (url) onOpen(url);
  };
  // A cross-origin frame cannot be told to reload; loading its current page again does the same.
  const reload = () => {
    if (!frame.current || !live) return;
    frame.current.src = page?.frameUrl && page.frameUrl.startsWith(liveOrigin + "/") ? page.frameUrl : live.url;
  };
  const toggle = (m: LiveMode) => {
    const next = mode === m ? null : m;
    setMode(next);
    post({ vc: "parent", type: "live-mode", mode: next, ...(next === "draw" ? { tool } : {}) });
  };
  const pickTool = (t: DrawTool) => {
    setTool(t);
    post({ vc: "parent", type: "live-mode", mode: "draw", tool: t });
  };
  const remove = (load: string, item: LiveAnnotation) => {
    // The frame owns this load's notes and reports the list again; earlier loads are the pane's alone.
    if (load === queue.current) post({ vc: "parent", type: "live-remove", id: item.id });
    else setQueue((q) => ({ ...q, byLoad: { ...q.byLoad, [load]: (q.byLoad[load] ?? []).filter((x) => x.id !== item.id) } }));
  };
  const canSend = !disabled && Boolean(live) && (items.length > 0 || note.trim().length > 0);
  const send = () => {
    if (canSend) onSend(items.slice(0, LIVE_MAX_ANNOTATIONS).map((x) => x.item), note.trim());
  };
  if (sendRef) sendRef.current = send;
  useEffect(() => () => void (sendRef && (sendRef.current = null)), [sendRef]);

  return (
    <div className="pane live">
      <div className="pane-h">
        <form className="live-url" onSubmit={submit}>
          <span className="live-dot" aria-hidden="true">●</span>
          <span>Live</span>
          <input aria-label="App URL on this machine" placeholder="http://localhost:5173/" value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} />
          <button className="mode-off" type="submit" title="Open this page of your app in the pane (localhost, 127.0.0.1 or [::1] only)">
            Open
          </button>
        </form>
        <span className="row" style={{ alignItems: "center", gap: 10 }}>
          {live && (
            <button className="mode-off" title="Load the page again" onClick={reload}>
              ↻ Reload
            </button>
          )}
          {live && (
            <button className="mode-off" title="Close the app: vc stops serving it" onClick={onCloseApp}>
              ✕ Close app
            </button>
          )}
          {onMaximize && (
            <button className={maximized ? "mode-on" : "mode-off"} aria-pressed={Boolean(maximized)} title={maximized ? "Bring the chat back (F or Esc)" : "Hide the chat so the app fills the window"} onClick={onMaximize}>
              {maximized ? "⤡ Restore" : "⤢ Maximize"}
              <Kbd hotkey={hotkeys["layout.maximize"]} />
            </button>
          )}
        </span>
      </div>
      {live && (
        <div className="pane-view" role="toolbar" aria-label="Notes and view">
          <span className="row live-modes">
            {MODES.map((m) => (
              <button key={m.mode} className={mode === m.mode ? "mode-on" : "mode-off"} aria-pressed={mode === m.mode} title={m.title} onClick={() => toggle(m.mode)}>
                {mode === m.mode ? m.on : m.label}
                <Kbd hotkey={m.key} />
              </button>
            ))}
            {mode === "draw" && (
              <span className="row draw-tools" role="radiogroup" aria-label="Drawing tool">
                {TOOLS.map((t) => (
                  <button key={t.tool} role="radio" aria-checked={tool === t.tool} className={tool === t.tool ? "mode-on" : "mode-off"} onClick={() => pickTool(t.tool)}>
                    {t.label}
                    <Kbd hotkey={t.key} />
                  </button>
                ))}
              </span>
            )}
          </span>
          <span className="row view-widths" role="radiogroup" aria-label="Viewport width">
            {VIEWPORTS.map((w) => (
              <button key={String(w)} role="radio" aria-checked={viewWidth === w} className={viewWidth === w ? "mode-on" : "mode-off"} title={w ? `Show the app ${w} px wide` : "Fit the app to the pane"} onClick={() => setViewWidth(w)}>
                {w ? `${w}` : "Fit"}
              </button>
            ))}
          </span>
          <button className={dark ? "mode-on" : "mode-off"} aria-pressed={dark} title="Ask the app for its dark theme (color-scheme, the dark class and data-theme on <html>)" onClick={() => setDark(!dark)}>
            ☾ Dark
          </button>
        </div>
      )}
      {live ? (
        <div className={viewWidth ? "frame-stage fixed" : "frame-stage"}>
          <iframe
            ref={frame}
            key={`${live.rev}`}
            className="screen-frame live-frame"
            title={`Live: ${live.target}`}
            src={live.url}
            style={viewWidth ? { width: viewWidth, flex: "none" } : undefined}
            onLoad={() => postView()}
          />
        </div>
      ) : (
        <div className="pane-empty">Open a page of your running app (a dev server on this machine) to use it here and leave notes on it.</div>
      )}
      {items.length > 0 && (
        <ol className="live-queue" aria-label="Notes to send">
          {items.map(({ load, item }, i) => (
            <li key={`${load}:${item.id}`}>
              <b aria-hidden="true">
                {KIND[item.kind]}
                {i + 1}
              </b>
              <span className="live-queue-text">{annotationLabel(item)}</span>
              {item.kind !== "draw" && item.element.source && (
                <span className="live-queue-src" title={`Where the page says this element's code is: ${item.element.source.file}`}>
                  {item.element.source.file.split("/").at(-1)}
                </span>
              )}
              <button aria-label={`Remove note ${i + 1}`} title="Remove" onClick={() => remove(load, item)}>
                ×
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="sfoot">
        <span className="live-page" title={page?.title}>
          {live ? (page ? page.url : `Loading ${live.target}…`) : "No app open"}
        </span>
        {live && (
          <>
            <input
              className="screen-note"
              aria-label="Message about the app"
              placeholder={items.length ? `${items.length} note${items.length === 1 ? "" : "s"} · anything to add…` : "Comment, draw or pick on the app, or type a note…"}
              value={note}
              maxLength={CAPS.message}
              disabled={disabled}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <button className="send" onClick={send} disabled={!canSend}>
              Send to Claude
              <Kbd hotkey={hotkeys["screen.send"]} />
            </button>
          </>
        )}
        <button className={live ? "mode-off live-exit" : "send"} onClick={onExit}>
          {exitLabel}
        </button>
      </div>
    </div>
  );
}
