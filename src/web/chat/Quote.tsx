import { useEffect, useState } from "react";
import { QUOTE_MAX } from "../../shared/frame-protocol";

/** Selected text the user may quote, with the viewport point the Quote button sits above. */
export type QuoteSelection = { text: string; x: number; y: number; source: "chat" | "screen"; file?: string };

/** The text as a Markdown quote, with the screen file it came from, followed by a blank line. */
export function quoteBlock(text: string, file?: string): string {
  const lines = text.trim().split(/\r?\n/).map((l) => `> ${l}`.trimEnd());
  return (file ? `> From ${file}:\n` : "") + lines.join("\n") + "\n\n";
}

/** Appends a quote to the draft, starting it on its own paragraph. */
export function appendQuote(draft: string, block: string): string {
  if (!draft) return block;
  return draft.replace(/\s*$/, "") + "\n\n" + block;
}

/** Reports text selected inside `container` (the chat), and null when that selection goes away. */
export function useChatSelection(container: () => Element | null, onChange: (q: QuoteSelection | null) => void): void {
  useEffect(() => {
    const check = () => {
      const sel = document.getSelection();
      const root = container();
      const text = sel && !sel.isCollapsed && sel.rangeCount ? sel.toString().trim() : "";
      if (!text || !root || !sel?.anchorNode || !root.contains(sel.anchorNode)) return onChange(null);
      const r = sel.getRangeAt(0).getBoundingClientRect();
      onChange({ text: text.slice(0, QUOTE_MAX), x: r.left + r.width / 2, y: r.top, source: "chat" });
    };
    document.addEventListener("selectionchange", check);
    return () => document.removeEventListener("selectionchange", check);
  }, [container, onChange]);
}

/** Floating button above a selection. mousedown is cancelled so clicking keeps the selection. */
export function QuoteButton(props: { at: QuoteSelection; onQuote: () => void; onDismiss: () => void }) {
  const { at, onDismiss } = props;
  const [pos, setPos] = useState({ x: at.x, y: at.y });
  useEffect(() => setPos({ x: at.x, y: at.y }), [at]);
  useEffect(() => {
    // The chat scrolls while Claude streams: follow the selection there. The screen frame reports its own scrolls.
    const onScroll = () => {
      if (at.source !== "chat") return;
      const sel = document.getSelection();
      if (!sel?.rangeCount) return onDismiss();
      const r = sel.getRangeAt(0).getBoundingClientRect();
      setPos({ x: r.left + r.width / 2, y: r.top });
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onDismiss();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("keydown", onKey);
    };
  }, [at, onDismiss]);
  const left = Math.max(8, Math.min(pos.x, window.innerWidth - 80));
  const top = Math.max(8, pos.y - 34);
  return (
    <button className="quote-btn" style={{ left, top }} onMouseDown={(e) => e.preventDefault()} onClick={props.onQuote}>
      ❝ Quote
    </button>
  );
}
