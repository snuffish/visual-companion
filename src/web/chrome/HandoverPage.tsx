import { useState } from "react";
import type { Handover } from "../../shared/protocol";

/**
 * After ⟲ Back: where the session goes on. Started from the Claude desktop app, vc has asked the OS to
 * open the session there; the link opens it again, and the terminal command stays as the fallback.
 */
export function HandoverPage({ handover }: { handover: Handover }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(handover.command).then(() => setCopied(true));
  };
  const toApp = handover.returnTo === "desktop" && handover.appUrl !== null;
  const command = (
    <div className="cmd">
      <span>{handover.command}</span>
      <button className="copy" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
    </div>
  );
  return (
    <div className="handover-done">
      {toApp ? (
        <>
          <h3>Continue in the Claude app</h3>
          <p>
            {handover.openedApp
              ? "The session opened in the Claude desktop app; the conversation, picks and mockups carry over. Not there? Open it again:"
              : "Open the session in the Claude desktop app; the conversation, picks and mockups carry over."}
          </p>
          <p className="handover-open">
            <a className="btn-blue" href={handover.appUrl!}>
              Open in Claude app
            </a>
          </p>
          <p>Or run this in a terminal:</p>
          {command}
        </>
      ) : (
        <>
          <h3>Continue in your terminal</h3>
          <p>Run this in a terminal; the conversation, picks and mockups carry over.</p>
          {command}
        </>
      )}
      <p>
        Last pick and build contract: <span className="mono" style={{ color: "var(--chalk-dim)" }}>{handover.resultPath}</span>
      </p>
      {handover.originalId && (
        <p style={{ marginTop: 6 }}>
          Your original {toApp ? "" : "terminal "}session ({handover.originalId.slice(0, 8)}) is older than this one: don't continue there.
        </p>
      )}
    </div>
  );
}
