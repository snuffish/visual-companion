import { QUOTE_MAX } from "../shared/frame-protocol";
import type { RuntimeCtx } from "./dom";

/** Reports selected text so the app can offer to quote it. The user decides whether it reaches the composer. */
export function installQuote(ctx: RuntimeCtx): void {
  const { doc, win, list, post } = ctx;
  let selTimer: ReturnType<typeof setTimeout> | undefined;
  const reportSelection = () => {
    clearTimeout(selTimer);
    selTimer = setTimeout(() => {
      const sel = win.getSelection();
      const text = sel && !sel.isCollapsed && sel.rangeCount ? sel.toString().trim() : "";
      if (!text || (sel?.anchorNode && (list.contains(sel.anchorNode) || sel.anchorNode.parentElement?.closest(".vc-comment")))) {
        return post({ vc: "screen", type: "selection", text: "", rect: null });
      }
      const r = sel!.getRangeAt(0).getBoundingClientRect();
      post({ vc: "screen", type: "selection", text: text.slice(0, QUOTE_MAX), rect: { x: r.left, y: r.top, w: r.width, h: r.height } });
    }, 120);
  };
  doc.addEventListener("selectionchange", reportSelection);
  win.addEventListener("scroll", reportSelection, true);
}
