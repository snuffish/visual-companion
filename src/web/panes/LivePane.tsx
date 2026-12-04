import { useAppHotkeys } from "@tanstack/react-hotkeys";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Kbd } from "../chrome/Hotkeys";
import type { LiveCard } from "../../shared/protocol";
import { VIEWPORTS, frameKeyEvent, liveMessage, type LiveParentMsg } from "../../shared/frame-protocol";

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
  onFrameKey?: (e: KeyboardEvent) => void;
  onMaximize?: () => void;
  maximized?: boolean;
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

/** The Live pane: the user's running app, framed through vc's live port. */
export function LivePane({ live, onOpen, onCloseApp, onExit, exitLabel, onFrameKey, onMaximize, maximized }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const hotkeys = useAppHotkeys();
  const frameKey = useRef(onFrameKey);
  frameKey.current = onFrameKey;
  const [typed, setTyped] = useState(live?.target ?? "");
  /** The page the frame is on now (the app's URL), from the runtime's ready message. */
  const [page, setPage] = useState<{ url: string; frameUrl: string; title: string } | null>(null);
  const [viewWidth, setViewWidth] = useState<number | null>(null);
  const [dark, setDark] = useState(false);
  const liveOrigin = live ? new URL(live.url).origin : null;

  useEffect(() => {
    setTyped(live?.target ?? "");
    setPage(null);
  }, [live?.rev, live?.target]);

  const post = (m: LiveParentMsg) => {
    if (liveOrigin) frame.current?.contentWindow?.postMessage(m, liveOrigin);
  };
  const postView = () => post({ vc: "parent", type: "view", width: viewWidth, dark });
  useEffect(() => postView(), [viewWidth, dark]);

  useEffect(() => {
    if (!live || !liveOrigin) return;
    const onMessage = (e: MessageEvent) => {
      const m = liveMessage(e, frame.current?.contentWindow, liveOrigin);
      if (!m) return;
      if (m.type === "ready") {
        setPage({ url: appUrl(m.url, live), frameUrl: m.url, title: m.title });
        // A new page in the frame starts with the pane's view.
        postView();
      } else if (m.type === "key") {
        const ev = frameKeyEvent(m);
        if (ev) frameKey.current?.(ev);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [live, liveOrigin, viewWidth, dark]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const url = typed.trim();
    if (url) onOpen(url);
  };
  // A cross-origin frame cannot be told to reload; loading its current page again does the same.
  const reload = () => {
    if (!frame.current || !live) return;
    const at = page?.frameUrl && page.frameUrl.startsWith(liveOrigin + "/") ? page.frameUrl : live.url;
    frame.current.src = at;
  };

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
        <div className="pane-view" role="toolbar" aria-label="View">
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
        <div className="pane-empty">
          Open a page of your running app (a dev server on this machine) to use it here and leave notes on it.
        </div>
      )}
      <div className="sfoot">
        <span className="live-page" title={page?.title}>
          {live ? (page ? page.url : `Loading ${live.target}…`) : "No app open"}
        </span>
        <button className="send" onClick={onExit}>
          {exitLabel}
        </button>
      </div>
    </div>
  );
}
