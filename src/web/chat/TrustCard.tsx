import type { TrustCard } from "../../shared/protocol";

export function TrustCardView({ card, onAnswer }: { card: TrustCard; onAnswer: (trusted: boolean) => void }) {
  return (
    <div className="card-amber" data-card={card.id}>
      <div className="card-h">Load this folder's settings?</div>
      <div className="card-code">{card.cwd}</div>
      <div className="card-text">Its project hooks, skills and permissions run when Claude starts. Your user settings load either way.</div>
      <div className="row">
        <button className="btn-blue" onClick={() => onAnswer(true)}>Trust</button>
        <button className="btn-ghost" onClick={() => onAnswer(false)}>User settings only</button>
      </div>
    </div>
  );
}
