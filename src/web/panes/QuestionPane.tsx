import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { useState } from "react";
import type { QuestionAnswer, QuestionCard } from "../../shared/protocol";
import { PREVIEW_SANDBOX, previewDoc } from "../../shared/frame-protocol";
import { PHONE_QUERY, useMediaQuery } from "../state/useMediaQuery";

type Props = { card: QuestionCard; onAnswer: (a: QuestionAnswer) => void };

/**
 * AskUserQuestion: a stub in the chat with the question opened beside it as a popover over the pane,
 * so the screen behind stays in view. Esc, × or the stub fold it; the stub opens it again.
 *
 * Sticky, like AppPopover's `sticky`: focus moving into the screen, a click on it or a window switch
 * must not fold it, because the user reads the screen to answer. The content stays mounted while
 * folded, so the answers given so far survive. (AppPopover has neither `side` nor `keepMounted`, so
 * this uses ui-sdk's Popover directly with the same cancel rule.)
 */
export function QuestionPrompt({ card, onAnswer }: Props) {
  const [open, setOpen] = useState(true);
  const [step, setStep] = useState(0);
  // Below 768px the pane is another tab: the question opens below its stub, over the chat.
  const phone = useMediaQuery(PHONE_QUERY);
  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        if (!next && (details.reason === "focus-out" || details.reason === "window-blur" || details.reason === "outside-press")) {
          details.cancel();
          return;
        }
        setOpen(next);
      }}
    >
      {/* The stub shows the question; its place in the card goes in the name and the tooltip. */}
      <PopoverTrigger
        className={open ? "stub open" : "stub"}
        aria-label={`Question ${step + 1} of ${card.questions.length}: ${card.questions[step]?.question ?? ""}`}
        title={`Question ${step + 1} of ${card.questions.length}${open ? (phone ? ", open below" : ", open beside the chat") : ""}`}
      >
        <span className="stub-q">{card.questions[step]?.question}</span>
        <span className="stub-open">open ›</span>
      </PopoverTrigger>
      <PopoverContent className="app-pop question-pop" aria-label="Question" side={phone ? "bottom" : "right"} align="start" sideOffset={10} collisionPadding={12} keepMounted>
        <QuestionPane card={card} onAnswer={onAnswer} step={step} onStep={setStep} onHide={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** The question itself: previews side by side, Other row, Answer. */
export function QuestionPane({
  card,
  onAnswer,
  step: stepProp,
  onStep,
  onHide,
}: Props & { step?: number; onStep?: (step: number) => void; onHide?: () => void }) {
  const [ownStep, setOwnStep] = useState(0);
  const step = stepProp ?? ownStep;
  const setStep = onStep ?? setOwnStep;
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

  const body = (o: QuestionCard["questions"][number]["options"][number]) => (
    <>
      {o.preview && <iframe className="q-preview" title={`Preview: ${o.label}`} sandbox={PREVIEW_SANDBOX} srcDoc={previewDoc(o.preview)} tabIndex={-1} />}
      <b>{o.label}</b>
      <p>{o.description}</p>
    </>
  );

  return (
    <div className="q-body" data-card={card.id}>
      <div className="pane-h">
        <span>Question · {q.header}</span>
        <span className="q-step">
          {step + 1} of {card.questions.length}
          {onHide && (
            <button className="q-hide" title="Hide (Esc)" aria-label="Hide the question" onClick={onHide}>
              ×
            </button>
          )}
        </span>
      </div>
      <p className="q-text">{q.question}</p>
      {q.multiSelect ? (
        <div className="q-opts" role="group" aria-label={q.header}>
          {q.options.map((o) => (
            <button key={o.label} className={picked.includes(o.label) ? "q-opt sel" : "q-opt"} aria-pressed={picked.includes(o.label)} onClick={() => toggle(o.label)}>
              {body(o)}
            </button>
          ))}
        </div>
      ) : (
        // One tab stop; the arrow keys move between the options and pick them, as native radios do.
        <RadioGroup className="q-opts" aria-label={q.header} value={picked[0] ?? null} onValueChange={(v) => v !== null && toggle(v)}>
          {q.options.map((o) => (
            <Radio key={o.label} value={o.label} className={picked.includes(o.label) ? "q-opt sel" : "q-opt"}>
              {body(o)}
            </Radio>
          ))}
        </RadioGroup>
      )}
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
