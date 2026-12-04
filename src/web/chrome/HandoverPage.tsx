import { useState } from "react";
import type { Handover } from "../../shared/protocol";

export function HandoverPage({ handover }: { handover: Handover }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(handover.command).then(() => setCopied(true));
  };
  return (
    <div className="handover-done">
      <h3>Continue in your terminal</h3>
      <p>Run this in a terminal; the conversation, picks and mockups carry over.</p>
      <div className="cmd">
        <span>{handover.command}</span>
        <button className="copy" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
      </div>
      <p>
        Last pick and build contract: <span className="mono" style={{ color: "#d1d1d6" }}>{handover.resultPath}</span>
      </p>
      {handover.originalId && (
        <p style={{ marginTop: 6 }}>
          Your original terminal session ({handover.originalId.slice(0, 8)}) is older than this one: don't continue there.
        </p>
      )}
    </div>
  );
}
