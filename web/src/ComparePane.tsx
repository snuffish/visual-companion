import { useState } from "react";
import type { ScreenCard } from "../../server/protocol";
import { earlierVersion, versionOf } from "../../server/screen-versions";

export type CompareMode = "side" | "onion" | "swipe";

const MODES: { mode: CompareMode; label: string; title: string }[] = [
  { mode: "side", label: "Side by side", title: "Both screens next to each other" },
  { mode: "onion", label: "Onion skin", title: "The newer screen over the older one; the slider sets how much shows through" },
  { mode: "swipe", label: "Swipe", title: "Drag the line to wipe between the two screens" },
];

export { versionOf };

/**
 * The screen to compare `screen` against: its earlier version (the one it `replaces`, else the closest
 * earlier `-vN` of the same name), else the screen shown just before it.
 */
export function previousVersion(screens: ScreenCard[], screen: ScreenCard): ScreenCard | null {
  const at = screens.findIndex((s) => s.id === screen.id);
  const before = at >= 0 ? screens.slice(0, at) : screens.filter((s) => s.id !== screen.id);
  const file = earlierVersion(
    before.map((s) => s.file),
    screen.file,
    screen.replaces,
  );
  const named = file ? [...before].reverse().find((s) => s.file === file) : undefined;
  return named ?? before[before.length - 1] ?? null;
}

type Props = {
  screens: ScreenCard[];
  /** Older screen, shown left or underneath. */
  before: ScreenCard;
  /** Newer screen, shown right or on top. */
  after: ScreenCard;
  onChange: (beforeId: string, afterId: string) => void;
  onExit: () => void;
  exitLabel: string;
};

/** Two screens side by side, as an onion skin or with a swipe line. Read-only: nothing here reaches Claude. */
export function ComparePane({ screens, before, after, onChange, onExit, exitLabel }: Props) {
  const [mode, setMode] = useState<CompareMode>("side");
  const [mix, setMix] = useState(50);
  const pick = (label: string, value: ScreenCard, set: (id: string) => void) => (
    <label className="compare-pick">
      {label}
      <select value={value.id} onChange={(e) => set(e.target.value)}>
        {screens.map((s) => (
          <option key={s.id} value={s.id}>
            {s.index}. {s.file}
          </option>
        ))}
      </select>
    </label>
  );
  const frame = (s: ScreenCard, cls: string, style?: React.CSSProperties) => (
    // Keyed by screen and side: a changed pick loads a fresh frame.
    <iframe key={`${cls}-${s.id}`} className={`screen-frame ${cls}`} title={s.file} src={s.url} style={style} />
  );
  const overlay = mode === "onion" ? { opacity: mix / 100 } : mode === "swipe" ? { clipPath: `inset(0 0 0 ${mix}%)` } : undefined;
  return (
    <div className="pane compare">
      <div className="pane-h">
        <span className="row" style={{ alignItems: "center", gap: 10 }}>
          {pick("Before", before, (id) => onChange(id, after.id))}
          {pick("After", after, (id) => onChange(before.id, id))}
        </span>
        <span className="compare-modes" role="group" aria-label="Compare mode">
          {MODES.map((m) => (
            <button key={m.mode} className={mode === m.mode ? "mode-on" : "mode-off"} aria-pressed={mode === m.mode} title={m.title} onClick={() => setMode(m.mode)}>
              {m.label}
            </button>
          ))}
        </span>
      </div>
      {mode === "side" ? (
        <div className="compare-side">
          {frame(before, "compare-before")}
          {frame(after, "compare-after")}
        </div>
      ) : (
        <div className="compare-stack">
          {frame(before, "compare-before")}
          {frame(after, "compare-after", overlay)}
          {mode === "swipe" && <div className="compare-line" style={{ left: `${mix}%` }} aria-hidden="true" />}
        </div>
      )}
      <div className="sfoot">
        <span>Comparing · read-only, nothing here reaches Claude</span>
        {mode !== "side" && (
          <label className="compare-mix">
            {mode === "onion" ? "Show through" : "Swipe"}
            <input
              type="range"
              min={0}
              max={100}
              value={mix}
              aria-label={mode === "onion" ? "How much of the newer screen shows" : "Where the swipe line sits"}
              onChange={(e) => setMix(Number(e.target.value))}
            />
          </label>
        )}
        <button className="send" onClick={onExit}>
          {exitLabel}
        </button>
      </div>
    </div>
  );
}
