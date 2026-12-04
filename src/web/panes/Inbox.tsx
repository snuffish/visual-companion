import { useEffect, useRef, useState } from "react";
import type { Asker, ScreenCard } from "../../shared/protocol";
import { Kbd } from "../chrome/Hotkeys";

import { INBOX_KEY } from "../chrome/pane-keys";
/** The pane's own key (src/web/chrome/pane-keys.ts). */
export { INBOX_KEY };

/** Main, a subagent's description, or Terminal. */
export function askerTag(a: Asker | undefined): string {
  if (!a || a.kind === "main") return "Main";
  if (a.kind === "cli") return "Terminal";
  return a.label || "Subagent";
}

/** "just now", "4 min", "2 h": how long a screen has waited. */
export function age(openedAt: number | undefined, now: number): string {
  if (!openedAt) return "";
  const s = Math.max(0, Math.round((now - openedAt) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`;
}

/**
 * The Inbox button in the screen pane's header, shown while two or more screens wait: a count, and a
 * list in inbox order (the next to answer first) with who asked and for how long. `open` is lifted so the
 * pane's I key can toggle it.
 */
export function InboxButton(props: { items: ScreenCard[]; current: string | null; open: boolean; onToggle: (open: boolean) => void; onPick: (id: string) => void }) {
  const { items, current, open, onToggle, onPick } = props;
  const box = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onToggle(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onToggle(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      clearInterval(t);
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open, onToggle]);
  return (
    <span className="inbox" ref={box}>
      <button className={open ? "mode-on" : "mode-off"} aria-expanded={open} aria-haspopup="listbox" title="Screens waiting for your answer" onClick={() => onToggle(!open)}>
        Inbox <span className="inbox-count">{items.length}</span>
        <Kbd hotkey={INBOX_KEY} />
      </button>
      {open && (
        <ul className="inbox-list" role="listbox" aria-label="Screens waiting for you">
          {items.map((c) => (
            <li key={c.id} role="option" aria-selected={c.id === current}>
              <button
                onClick={() => {
                  onPick(c.id);
                  onToggle(false);
                }}
              >
                <span className="inbox-file">{c.file}</span>
                {c.confidence && c.confidence !== "high" && (
                  <span className={`inbox-conf ${c.confidence}`} title={`Claude is ${c.confidence === "low" ? "unsure" : "fairly sure"} of its recommendation`}>
                    {c.confidence}
                  </span>
                )}
                <span className={`inbox-tag ${c.asker?.kind ?? "main"}`}>{askerTag(c.asker)}</span>
                <span className="inbox-age">{age(c.openedAt, now)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
