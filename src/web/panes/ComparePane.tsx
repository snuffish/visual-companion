import { useEffect, useRef, useState } from "react";
import type { ScreenCard } from "../../shared/protocol";
import type { DiffEntry } from "../state/state";
import { earlierVersion, versionOf } from "../../shared/screen-versions";

export type CompareMode = "side" | "onion" | "swipe" | "diff";

const MODES: { mode: CompareMode; label: string; title: string }[] = [
  { mode: "side", label: "Side by side", title: "Both screens next to each other" },
  { mode: "onion", label: "Onion skin", title: "The newer screen over the older one; the slider sets how much shows through" },
  { mode: "swipe", label: "Swipe", title: "Drag the line to wipe between the two screens" },
  { mode: "diff", label: "Diff", title: "Pixel diff: both screens are screenshotted at this width and differences shown in red" },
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
  /** The pixel diff of this pair, if asked for; `onDiff` asks the server for it at a width in px. */
  diff?: DiffEntry;
  onDiff?: (width: number) => void;
};

/** "92.4% match" grid, top row first, one cell per third of the width and height. */
function DiffGrid({ grid }: { grid: number[][] }) {
  return (
    <table className="diff-grid" aria-label="Match per area, top row first">
      <tbody>
        {grid.map((row, y) => (
          <tr key={y}>
            {row.map((p, x) => (
              <td key={x} className={p >= 99 ? "same" : p >= 90 ? "near" : "off"}>
                {p}%
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Two screens side by side, as an onion skin or with a swipe line. Read-only: nothing here reaches Claude. */
export function ComparePane({ screens, before, after, onChange, onExit, exitLabel, diff, onDiff }: Props) {
  const [mode, setMode] = useState<CompareMode>("side");
  const [mix, setMix] = useState(50);
  const body = useRef<HTMLDivElement>(null);
  // The diff is made once per pair, at the width the pane has when it is first asked for.
  useEffect(() => {
    if (mode === "diff" && !diff && onDiff) onDiff(body.current?.clientWidth || 1280);
  }, [mode, diff, onDiff]);
  const modes = MODES.filter((m) => m.mode !== "diff" || onDiff);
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
          {modes.map((m) => (
            <button key={m.mode} className={mode === m.mode ? "mode-on" : "mode-off"} aria-pressed={mode === m.mode} title={m.title} onClick={() => setMode(m.mode)}>
              {m.label}
            </button>
          ))}
        </span>
      </div>
      {mode === "diff" ? (
        <div className="compare-diff" ref={body}>
          {!diff || "loading" in diff ? (
            <div className="pane-empty">Screenshotting both screens…</div>
          ) : "error" in diff ? (
            <div className="pane-empty" role="alert">
              {diff.error}
            </div>
          ) : (
            <>
              <div className="diff-summary">
                <b>{diff.diff.percent}% match</b> at {diff.diff.width}px
                {diff.diff.sizeMismatch && <span> · the screens differ in size; only the part they share is compared</span>}
                <DiffGrid grid={diff.diff.grid} />
              </div>
              <img className="diff-image" src={diff.diff.image} alt="Differences between the two screens in red" />
            </>
          )}
        </div>
      ) : mode === "side" ? (
        <div className="compare-side" ref={body}>
          {frame(before, "compare-before")}
          {frame(after, "compare-after")}
        </div>
      ) : (
        <div className="compare-stack" ref={body}>
          {frame(before, "compare-before")}
          {frame(after, "compare-after", overlay)}
          {mode === "swipe" && <div className="compare-line" style={{ left: `${mix}%` }} aria-hidden="true" />}
        </div>
      )}
      <div className="sfoot">
        <span>Comparing · read-only, nothing here reaches Claude</span>
        {(mode === "onion" || mode === "swipe") && (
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
