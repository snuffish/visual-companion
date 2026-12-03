import { useState } from "react";
import type { QuestionAnswer, QuestionCard } from "../../server/protocol";
import { PREVIEW_SANDBOX, previewDoc } from "./frame-protocol";

/** AskUserQuestion takes the pane (pick A): previews side by side, Other row, Answer. */
export function QuestionPane({ card, onAnswer }: { card: QuestionCard; onAnswer: (a: QuestionAnswer) => void }) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState("");
  const q = card.questions[step];
  if (!q) return null;

  const toggle = (label: string) =>
    setPicked((p) => (q.multiSelect ? (p.includes(label) ? p.filter((x) => x !== label) : [...p, label]) : [label]));

  const answer = other.trim() || picked.join(", ");
  const next = () => {
    if (!answer) return;
    const all = { ...answers, [q.question]: answer };
    if (step + 1 < card.questions.length) {
      setAnswers(all);
      setStep(step + 1);
      setPicked([]);
      setOther("");
    } else onAnswer({ answers: all });
  };

  return (
    <div className="pane" data-card={card.id}>
      <div className="pane-h">
        <span>Question · {q.header}</span>
        <span>
          {step + 1} of {card.questions.length}
        </span>
      </div>
      <p className="q-text">{q.question}</p>
      <div className="q-opts" role={q.multiSelect ? "group" : "radiogroup"}>
        {q.options.map((o) => (
          <button
            key={o.label}
            className={picked.includes(o.label) ? "q-opt sel" : "q-opt"}
            aria-pressed={picked.includes(o.label)}
            onClick={() => toggle(o.label)}
          >
            {o.preview && <iframe className="q-preview" title={`Preview: ${o.label}`} sandbox={PREVIEW_SANDBOX} srcDoc={previewDoc(o.preview)} tabIndex={-1} />}
            <b>{o.label}</b>
            <p>{o.description}</p>
          </button>
        ))}
      </div>
      <div className="q-other">
        Other:
        <input
          placeholder="Type your own answer…"
          value={other}
          onChange={(e) => setOther(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && next()}
        />
        <button className="q-answer" onClick={next} disabled={!answer}>
          Answer
        </button>
      </div>
    </div>
  );
}
