import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { QuestionAnswer, QuestionCard } from "../../shared/protocol";
import { PREVIEW_SANDBOX, previewDoc } from "../../shared/frame-protocol";

type Props = { card: QuestionCard; onAnswer: (a: QuestionAnswer) => void };

/**
 * AskUserQuestion: a stub in the chat with the question opened beside it as a popover over the pane,
 * so the screen behind stays in view. Esc or × folds it into the stub; the stub opens it again.
 */
export function QuestionPrompt({ card, onAnswer }: Props) {
  const [open, setOpen] = useState(true);
  const [step, setStep] = useState(0);
  const stub = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const style = useAnchoredPosition(stub, pop, open);
  return (
    <>
      <button ref={stub} className={open ? "stub open" : "stub"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        ❓ Question {step + 1} of {card.questions.length} · {open ? "answer beside →" : "show"}
      </button>
      {/* Hidden, not unmounted, while folded: the answers so far survive. */}
      {createPortal(
        <div ref={pop} className="q-pop" hidden={!open} style={style} role="dialog" aria-label="Question" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
          <QuestionPane card={card} onAnswer={onAnswer} step={step} onStep={setStep} onHide={() => setOpen(false)} />
        </div>,
        document.body,
      )}
    </>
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

const GAP = 10;
const EDGE = 12;
const TOP_BAR = 48;
const MAX_W = 760;
/** Narrower than this beside the stub, the popover drops below it instead. */
const MIN_W = 380;

/**
 * Fixed position for the popover: beside the anchor's right edge, its top level with the anchor, clamped
 * into the viewport. Follows the anchor as the chat scrolls, the rail resizes or the window changes.
 */
function useAnchoredPosition(anchor: RefObject<HTMLElement | null>, pop: RefObject<HTMLElement | null>, open: boolean): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a || !open) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const r = a.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // The content's full height, not the box's: the box is capped by the last placement's maxHeight,
      // and reading it back would keep the popover squeezed after the window grows again.
      const p = pop.current;
      const h = p ? p.scrollHeight + p.offsetHeight - p.clientHeight : 0;
      const beside = vw - (r.right + GAP) - EDGE >= MIN_W;
      const left = beside ? r.right + GAP : Math.max(EDGE, r.left);
      const width = Math.min(MAX_W, vw - left - EDGE);
      const want = beside ? r.top - 8 : r.bottom + GAP;
      const top = Math.max(TOP_BAR, Math.min(want, vh - EDGE - h));
      setStyle({ left, top, width, maxHeight: vh - top - EDGE });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    ro?.observe(a);
    if (pop.current) ro?.observe(pop.current);
    // The content can grow inside a capped box without the box resizing.
    if (pop.current?.firstElementChild) ro?.observe(pop.current.firstElementChild);
    window.addEventListener("resize", schedule);
    document.addEventListener("scroll", schedule, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      ro?.disconnect();
      window.removeEventListener("resize", schedule);
      document.removeEventListener("scroll", schedule, true);
    };
  }, [anchor, pop, open]);
  return style;
}
