import { useState } from "react";
import type { ApprovalAnswer, ApprovalCard } from "../../shared/protocol";

export function ApprovalCardView({ card, onAnswer }: { card: ApprovalCard; onAnswer: (a: ApprovalAnswer) => void }) {
  const [denying, setDenying] = useState(false);
  const [note, setNote] = useState("");
  return (
    <div className="card-amber" data-card={card.id}>
      <div className="card-h">Approve {card.tool}?</div>
      <div className="card-code">{card.detail}</div>
      {card.rule && (
        <div className="card-rule">
          Always saves <code>{card.rule}</code> · this session only
        </div>
      )}
      {denying && (
        <input
          className="deny-note"
          autoFocus
          placeholder="Tell Claude why or what to do instead (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && onAnswer({ decision: "deny", note })}
        />
      )}
      <div className="row">
        {denying ? (
          <>
            <button className="btn-deny" onClick={() => onAnswer({ decision: "deny", note })}>Deny</button>
            <button className="btn-ghost" onClick={() => setDenying(false)}>Back</button>
          </>
        ) : (
          <>
            <button className="btn-blue" onClick={() => onAnswer({ decision: "allow" })}>Allow</button>
            {card.rule && <button className="btn-ghost" onClick={() => onAnswer({ decision: "always" })}>Always</button>}
            <button className="btn-deny" onClick={() => setDenying(true)}>Deny…</button>
          </>
        )}
      </div>
    </div>
  );
}
