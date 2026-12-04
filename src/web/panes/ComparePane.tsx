import { useAppHotkeys, type Hotkey } from "@tanstack/react-hotkeys";
import { useEffect, useRef, useState } from "react";
import { Kbd } from "../chrome/Hotkeys";
import { CAPS, type ScreenCard } from "../../shared/protocol";
import { DRAW_TOOLS, screenMessage, screenOrigin, type DrawTool, type ParentMsg, type ScreenState } from "../../shared/frame-protocol";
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
  /** Send to Claude: the comments and drawings on the newer screen, and the note. Absent: read-only. */
  onSend?: (state: ScreenState, note: string) => void;
  /** Bumped when the server took the notes: the newer screen reloads clean. */
  sentSignal?: number;
  disabled?: boolean;
  /** Set to the pane's Send while it is mounted, for the app's Send hotkey. */
  sendRef?: { current: (() => void) | null };
};

/** "2 comments · 1 drawing" */
export function notesSummary(s: Pick<ScreenState, "comments" | "drawings">): string {
  const parts: string[] = [];
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  if (s.comments.length) parts.push(n(s.comments.length, "comment"));
  if (s.drawings?.length) parts.push(n(s.drawings.length, "drawing"));
  return parts.join(" · ");
}

const EMPTY: ScreenState = { choices: [], fields: {}, ranks: {}, sliders: {}, comments: [] };
// The frame handles these keys itself (src/runtime/index.ts), so they are labels here, not app hotkeys.
const TOOLS: { tool: DrawTool; label: string; key: Hotkey }[] = [
  { tool: "box", label: "▭ Box", key: "B" },
  { tool: "pen", label: "〰 Pen", key: "W" },
  { tool: "arrow", label: "↗ Arrow", key: "A" },
];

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

/**
 * Two screens side by side, as an onion skin or with a swipe line. Comment and Draw work on the newer
 * screen; Send gives them to Claude as a chat message naming both screens.
 */
export function ComparePane({ screens, before, after, onChange, onExit, exitLabel, diff, onDiff, onSend, sentSignal = 0, disabled, sendRef }: Props) {
  const [mode, setMode] = useState<CompareMode>("side");
  const hotkeys = useAppHotkeys();
  const afterFrame = useRef<HTMLIFrameElement | null>(null);
  const [notes, setNotes] = useState<ScreenState>(EMPTY);
  const [commentMode, setCommentMode] = useState(false);
  const [drawMode, setDrawMode] = useState(false);
  const [tool, setTool] = useState<DrawTool>("box");
  const [note, setNote] = useState("");
  /** Bumped to load the newer screen again, clean, after Send. */
  const [reload, setReload] = useState(0);
  const waiters = useRef<((s: ScreenState) => void)[]>([]);

  const post = (m: ParentMsg) => afterFrame.current?.contentWindow?.postMessage(m, screenOrigin(after.url));
  // Another newer screen, or a clean reload: nothing annotated yet.
  useEffect(() => {
    setNotes(EMPTY);
    setCommentMode(false);
    setDrawMode(false);
  }, [after.id, reload]);
  const first = useRef(sentSignal);
  useEffect(() => {
    if (sentSignal === first.current) return;
    setNote("");
    setReload((n) => n + 1);
  }, [sentSignal]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = screenMessage(e, afterFrame.current?.contentWindow);
      if (!m) return;
      if (m.type === "state" || m.type === "collected") {
        setNotes({ ...EMPTY, comments: Array.isArray(m.state.comments) ? m.state.comments : [], ...(Array.isArray(m.state.drawings) ? { drawings: m.state.drawings } : {}) });
        if (m.type === "collected") for (const w of waiters.current.splice(0)) w(m.state);
      } else if (m.type === "comment-mode") setCommentMode(m.on === true);
      else if (m.type === "draw-mode") {
        setDrawMode(m.on === true);
        if ((DRAW_TOOLS as readonly unknown[]).includes(m.tool)) setTool(m.tool!);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [after.id]);

  const toggleComments = () => {
    const on = !commentMode;
    setCommentMode(on);
    if (on) setDrawMode(false);
    post({ vc: "parent", type: "comment-mode", on });
  };
  const toggleDraw = () => {
    const on = !drawMode;
    setDrawMode(on);
    if (on) setCommentMode(false);
    post({ vc: "parent", type: "draw-mode", on, tool });
  };
  const pickTool = (t: DrawTool) => {
    setTool(t);
    post({ vc: "parent", type: "draw-mode", on: true, tool: t });
  };
  const summary = notesSummary(notes);
  const canSend = Boolean(onSend) && !disabled && (Boolean(summary) || note.trim().length > 0);
  const send = () => {
    if (!canSend || !onSend) return;
    // The frame's own state, asked for at Send; the last one it reported if it does not answer.
    const done = (s: ScreenState) => onSend({ ...EMPTY, comments: s.comments ?? [], ...(s.drawings?.length ? { drawings: s.drawings } : {}) }, note.trim());
    const timer = setTimeout(() => {
      waiters.current = [];
      done(notes);
    }, 1500);
    waiters.current.push((s) => {
      clearTimeout(timer);
      done(s);
    });
    post({ vc: "parent", type: "collect" });
  };
  if (sendRef) sendRef.current = send;
  useEffect(() => () => void (sendRef && (sendRef.current = null)), [sendRef]);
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
    // Keyed by screen and side: a changed pick loads a fresh frame (the newer one again after Send).
    <iframe
      key={`${cls}-${s.id}${cls === "compare-after" ? `-${reload}` : ""}`}
      ref={cls === "compare-after" ? afterFrame : undefined}
      className={`screen-frame ${cls}`}
      title={s.file}
      src={s.url}
      style={style}
    />
  );
  const overlay = mode === "onion" ? { opacity: mix / 100 } : mode === "swipe" ? { clipPath: `inset(0 0 0 ${mix}%)` } : undefined;
  return (
    <div className="pane compare">
      <div className="pane-h">
        <span className="row" style={{ alignItems: "center", gap: 10 }}>
          {pick("Before", before, (id) => onChange(id, after.id))}
          {pick("After", after, (id) => onChange(before.id, id))}
        </span>
        {onSend && mode !== "diff" && (
          <span className="row compare-notes" style={{ alignItems: "center", gap: 4 }}>
            <button className={commentMode ? "mode-on" : "mode-off"} title={`Click any element of ${after.file} and say what to change`} onClick={toggleComments}>
              {commentMode ? "✎ Comment mode on" : "✎ Comment"}
              <Kbd hotkey="C" />
            </button>
            <button className={drawMode ? "mode-on" : "mode-off"} title={`Drag a box over an area of ${after.file}; Claude gets the note and a cropped image`} onClick={toggleDraw}>
              {drawMode ? "▭ Drawing (Esc to stop)" : "▭ Draw"}
              <Kbd hotkey="D" />
            </button>
            {drawMode && (
              <span className="row draw-tools" role="radiogroup" aria-label="Drawing tool" style={{ gap: 4 }}>
                {TOOLS.map((t) => (
                  <button key={t.tool} role="radio" aria-checked={tool === t.tool} className={tool === t.tool ? "mode-on" : "mode-off"} onClick={() => pickTool(t.tool)}>
                    {t.label}
                    <Kbd hotkey={t.key} />
                  </button>
                ))}
              </span>
            )}
          </span>
        )}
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
        {onSend ? (
          <span className="compare-sum">{summary ? `${summary} on ${after.file}` : `Comment or draw on ${after.file} to send Claude notes`}</span>
        ) : (
          <span>Comparing · read-only, nothing here reaches Claude</span>
        )}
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
        {onSend && (
          <>
            <input
              className="screen-note"
              aria-label={`Message about ${after.file}`}
              placeholder="Anything to add about the newer screen…"
              value={note}
              maxLength={CAPS.message}
              disabled={disabled}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <button className="send" onClick={send} disabled={!canSend}>
              Send to Claude
              <Kbd hotkey={hotkeys["screen.send"]} />
            </button>
          </>
        )}
        <button className={onSend ? "mode-off live-exit" : "send"} onClick={onExit}>
          {exitLabel}
        </button>
      </div>
    </div>
  );
}
