import { useEffect, useRef, useState } from "react";
import { useAppHotkeys } from "@tanstack/react-hotkeys";
import { returnLabel, type ReturnTarget } from "../../shared/protocol";
import { Kbd } from "./Hotkeys";

/** "4s", then "1m 4s". */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/**
 * The card over the chat and the pane while Claude Code starts (connecting-overlay-builder.html).
 * It only shows the state: App makes the page under it inert, so it also takes no clicks, focus or keys.
 */
export function ConnectingOverlay(props: {
  state: "starting" | "failed";
  /** The header's folder line, "<cwd> · new session". */
  context: string;
  /** The socket's hello arrived: step 1 is done. */
  connected: boolean;
  /** Why Claude Code did not start, from the server. */
  error: string | null;
  /** The session's thread id: a new one starts the count again. */
  sessionKey: string;
  /** Where Back hands over: the CLI or the Claude app. */
  returnTo?: ReturnTarget;
  onBack: () => void;
}) {
  const hotkeys = useAppHotkeys();
  const failed = props.state === "failed";
  const back = `⟲ Back to ${returnLabel(props.returnTo)}`;
  const [since, setSince] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const lastKey = useRef(props.sessionKey);
  // The first hello gives the page its thread id; only a switch to another session restarts the count.
  useEffect(() => {
    if (lastKey.current && lastKey.current !== props.sessionKey) {
      setSince(Date.now());
      setNow(Date.now());
    }
    lastKey.current = props.sessionKey;
  }, [props.sessionKey]);
  useEffect(() => {
    if (failed) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [failed]);

  return (
    <div className={failed ? "connecting failed" : "connecting"} role="dialog" aria-modal="true" aria-labelledby="connecting-heading">
      <div className="connecting-card">
        <div className="connecting-brand">
          <span className="connecting-title">Visual Companion</span>
          {props.context && (
            <span className="connecting-context" title={props.context}>
              {props.context}
            </span>
          )}
          <span className="connecting-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
        <div className="connecting-head">
          {failed ? <span className="connecting-x" aria-hidden="true">✕</span> : <span className="connecting-ring big" aria-hidden="true" />}
          <h4 id="connecting-heading" aria-live="polite">
            {failed ? "Claude Code didn't start" : "Starting Claude Code…"}
          </h4>
          {/* A page opened on a failed start timed nothing: no "0s". */}
          {(!failed || now - since >= 1000) && <span className="connecting-elapsed">{formatElapsed(now - since)}</span>}
        </div>
        <ul className="connecting-steps">
          <Step status={props.connected ? "done" : "now"}>Connected to vc</Step>
          {failed ? (
            <Step status="bad">Claude Code didn't start</Step>
          ) : (
            <Step status={props.connected ? "now" : "todo"}>Starting Claude Code and checking your subscription</Step>
          )}
          <Step status="todo">Ready for your messages</Step>
        </ul>
        {failed && props.error && <p className="connecting-error">{props.error}</p>}
        <p className="connecting-note">
          {failed
            ? `Fix it and run vc again, or go back to the ${returnLabel(props.returnTo)}.`
            : `The chat and screens open when Claude Code is ready. Stuck? ${back} ends this start.`}
        </p>
        {failed && (
          <div className="connecting-foot">
            <button className="btn-ghost" onClick={props.onBack}>
              {back}
              <Kbd hotkey={hotkeys["app.back"]} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Step(props: { status: "done" | "now" | "todo" | "bad"; children: string }) {
  const mark =
    props.status === "done" ? "✓" : props.status === "bad" ? "✕" : props.status === "now" ? <span className="connecting-ring" /> : <span className="connecting-todo" />;
  return (
    <li className={props.status}>
      <span className="connecting-mark" aria-hidden="true">
        {mark}
      </span>
      {props.children}
    </li>
  );
}
