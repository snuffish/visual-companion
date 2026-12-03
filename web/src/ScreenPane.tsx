import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { ScreenCard } from "../../server/protocol";
import { SCREEN_SANDBOX, screenMessage, type ParentMsg, type ScreenState } from "./frame-protocol";

export type ScreenPaneHandle = {
  /** Current picks from the frame (asks it, falls back to the last state it reported). */
  collect: () => Promise<ScreenState>;
};

const EMPTY: ScreenState = { choices: [], fields: {}, ranks: {}, sliders: {}, comments: [] };

type Props = {
  screen: ScreenCard;
  disabled: boolean;
  onSend: () => void;
  onEvent: (event: unknown) => void;
};

/** The screen pane: header, sandboxed frame, footer summary and Send (pick A layout, pick B comments). */
export const ScreenPane = forwardRef<ScreenPaneHandle, Props>(function ScreenPane({ screen, disabled, onSend, onEvent }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const last = useRef<ScreenState>(EMPTY);
  const waiters = useRef<((s: ScreenState) => void)[]>([]);
  const [summary, setSummary] = useState("Nothing picked yet");
  const [commentMode, setCommentMode] = useState(false);

  useEffect(() => {
    last.current = EMPTY;
    setSummary("Nothing picked yet");
    setCommentMode(false);
  }, [screen.id]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = screenMessage(e, frame.current?.contentWindow);
      if (!m) return;
      if (m.type === "state" || m.type === "collected") {
        last.current = m.state;
        setSummary(m.summary);
        if (m.type === "collected") for (const w of waiters.current.splice(0)) w(m.state);
      } else if (m.type === "comment-mode") setCommentMode(m.on);
      else if (m.type === "event") onEvent(m.event);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onEvent]);

  const post = (m: ParentMsg) => frame.current?.contentWindow?.postMessage(m, "*");

  useImperativeHandle(ref, () => ({
    collect: () =>
      new Promise<ScreenState>((resolve) => {
        const timer = setTimeout(() => {
          waiters.current = waiters.current.filter((w) => w !== done);
          resolve(last.current);
        }, 1500);
        const done = (s: ScreenState) => {
          clearTimeout(timer);
          resolve(s);
        };
        waiters.current.push(done);
        post({ vc: "parent", type: "collect" });
      }),
  }));

  const toggleComments = () => {
    const on = !commentMode;
    setCommentMode(on);
    post({ vc: "parent", type: "comment-mode", on });
  };

  return (
    <div className="pane">
      <div className="pane-h">
        <span>{screen.file}</span>
        <span className="row" style={{ alignItems: "center", gap: 10 }}>
          <button className={commentMode ? "mode-on" : "mode-off"} onClick={toggleComments}>
            {commentMode ? "✎ Comment mode on (C)" : "✎ Comment (C)"}
          </button>
          <span>
            screen {screen.index} of {screen.total}
          </span>
        </span>
      </div>
      <iframe ref={frame} key={screen.id} className="screen-frame" title={screen.file} sandbox={SCREEN_SANDBOX} src={screen.url} />
      <div className="sfoot">
        <span>{summary}</span>
        <button className="send" onClick={onSend} disabled={disabled}>
          Send to Claude
        </button>
      </div>
    </div>
  );
});
