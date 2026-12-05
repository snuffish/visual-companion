import { useEffect, useState } from "react";
import type { Asker, ScreenCard } from "../../shared/protocol";
import { Kbd } from "../chrome/Hotkeys";
import { AppPopover } from "../ui/AppPopover";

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
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [open]);
  // The popover closes on Escape, an outside press and focus leaving it; `open` stays the app's, so the I key can drive it.
  return (
    <span className="inbox">
      <AppPopover
        label="Inbox"
        popupLabel="Screens waiting for you"
        triggerClassName={open ? "mode-on" : "mode-off"}
        className="inbox-pop"
        open={open}
        onOpenChange={onToggle}
        trigger={
          <>
            Inbox <span className="inbox-count">{items.length}</span>
            <Kbd hotkey={INBOX_KEY} />
          </>
        }
      >
        <ul
          className="inbox-list"
          role="listbox"
          aria-label="Screens waiting for you"
          // Focus is in the list while it is open, where the app's I hotkey does not reach: I closes it again here.
          onKeyDown={(e) => {
            if (e.key.toLowerCase() !== INBOX_KEY.toLowerCase() || e.ctrlKey || e.metaKey || e.altKey) return;
            e.preventDefault();
            e.stopPropagation();
            onToggle(false);
          }}
        >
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
      </AppPopover>
    </span>
  );
}
