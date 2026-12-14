import type { ScreenState } from "../shared/frame-protocol";
import { MAX_ENTRIES, MAX_VALUE } from "../shared/limits";
import { autoGrow, enterLeaves, isRecord, selectorFor, type RuntimeCtx } from "./dom";

/** fx/fy: where the pin sits inside its element, as a fraction of its box, so the pin follows the element. */
/** `carried`: came over from the earlier version of the screen. */
type Comment = { n: number; el: Element; fx: number; fy: number; note: string; carried: boolean; pin: HTMLElement; outline: HTMLElement; card: HTMLElement; item: HTMLElement; label: HTMLElement };

export type CommentsHandle = {
  state: () => ScreenState["comments"];
  relayout: () => void;
  add: (el: Element, x: number, y: number) => void;
  apply: (raw: Record<string, unknown>, opts: { from?: string; carried?: boolean }) => void;
};

export function installComments(ctx: RuntimeCtx): CommentsHandle {
  const { doc, win, root, list, post, report } = ctx;
  const comments: Comment[] = [];
  let counter = 0;

  // ---- Comments (pick B): mode button in the pane header or key C; pins, outline, editable list
  const place = (c: Comment) => {
    const r = c.el.getBoundingClientRect();
    c.outline.style.left = `${r.left + win.scrollX - 3}px`;
    c.outline.style.top = `${r.top + win.scrollY - 3}px`;
    c.outline.style.width = `${r.width + 6}px`;
    c.outline.style.height = `${r.height + 6}px`;
    c.pin.style.left = `${r.left + c.fx * r.width + win.scrollX}px`;
    c.pin.style.top = `${r.top + c.fy * r.height + win.scrollY}px`;
    // The note lives beside its dot; flip to the left of the dot when it would run off the right edge.
    const px = r.left + c.fx * r.width + win.scrollX;
    const vw = doc.documentElement.clientWidth;
    const flip = vw > 0 && px + 16 + c.card.offsetWidth > vw + win.scrollX && px - 16 - c.card.offsetWidth >= win.scrollX;
    c.card.classList.toggle("vc-flip", flip);
    c.card.style.left = `${flip ? px - 16 - c.card.offsetWidth : px + 16}px`;
    c.card.style.top = `${r.top + c.fy * r.height + win.scrollY - 10}px`;
  };
  // Sliders, rank moves, CSS transitions and window resizes all move elements: re-place every pin.
  const relayout = () => comments.forEach(place);
  const resized = typeof ResizeObserver !== "undefined" ? new ResizeObserver(relayout) : null;
  const fraction = (v: number, start: number, size: number) => (size > 0 ? Math.min(1, Math.max(0, (v - start) / size)) : 0.5);

  const renumberComments = () => {
    comments.forEach((c, i) => {
      c.n = i + 1;
      c.pin.textContent = String(c.n);
      c.card.querySelector("b")!.textContent = String(c.n);
      c.item.querySelector("b")!.textContent = String(c.n);
    });
    // The top-right index is an anchor list (jump to, remove, overview); the editable note sits beside its dot.
    // It floats over the page, so the author's markup is left untouched: selectors stay valid.
    doc.body.classList.toggle("vc-has-comments", comments.length > 0);
    relayout();
  };

  /** `restoring`: put back from a saved state, so no focus jump and no click event for the log. */
  /** `from`: the comment was carried over from that earlier screen (a tag on its card says so). */
  const addComment = (el: Element, x: number, y: number, note = "", restoring = false, from: string | null = null) => {
    // The server refuses a result with more comments; the click just does nothing past the cap.
    if (comments.length >= MAX_ENTRIES) return null;
    note = note.slice(0, MAX_VALUE);
    const pin = doc.createElement("div");
    pin.className = "vc-pin";
    const outline = doc.createElement("div");
    outline.className = "vc-outline";
    const card = doc.createElement("div");
    card.className = "vc-comment";
    const num = doc.createElement("b");
    const text = doc.createElement("textarea");
    text.rows = 1;
    text.placeholder = "What should change here?";
    text.maxLength = MAX_VALUE;
    text.value = note;
    const growNote = autoGrow(text);
    enterLeaves(text);
    const del = doc.createElement("button");
    del.type = "button";
    del.title = "Remove comment";
    del.textContent = "×";
    card.append(num, text, del);
    if (from !== null) {
      const tag = doc.createElement("span");
      tag.className = "vc-from";
      tag.textContent = `from ${from}`;
      tag.title = "Carried over from the earlier version; remove it with × if it no longer applies";
      card.insertBefore(tag, text);
    }
    const item = doc.createElement("div");
    item.className = "vc-index-item";
    item.tabIndex = 0;
    item.setAttribute("role", "button");
    const inum = doc.createElement("b");
    const label = doc.createElement("span");
    const idel = doc.createElement("button");
    idel.type = "button";
    idel.title = "Remove comment";
    idel.textContent = "×";
    item.append(inum, label, idel);
    list.appendChild(item);
    doc.body.append(outline, pin, card);
    const r = el.getBoundingClientRect();
    const c: Comment = { n: ++counter, el, fx: fraction(x, r.left, r.width), fy: fraction(y, r.top, r.height), note, carried: from !== null, pin, outline, card, item, label };
    comments.push(c);
    const showLabel = () => {
      c.label.textContent = c.note.trim() || "(no note yet)";
      c.item.classList.toggle("empty", !c.note.trim());
    };
    showLabel();
    renumberComments();
    growNote();
    place(c);
    resized?.observe(el);
    text.addEventListener("input", () => {
      c.note = text.value;
      showLabel();
      report();
    });
    const remove = (e: Event) => {
      e.stopPropagation();
      drop(c);
      renumberComments();
      report();
    };
    del.addEventListener("click", remove);
    idel.addEventListener("click", remove);
    const jump = () => {
      pin.scrollIntoView?.({ block: "center", behavior: "smooth" });
      text.focus({ preventScroll: true });
      for (const k of [pin, card, outline]) {
        k.classList.remove("vc-flash");
        void k.offsetWidth;
        k.classList.add("vc-flash");
      }
    };
    item.addEventListener("click", jump);
    item.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target === item) {
        e.preventDefault();
        jump();
      }
    });
    if (restoring) return c;
    text.focus();
    post({ vc: "screen", type: "event", event: { type: "comment", selector: selectorFor(el, root) } });
    report();
    return c;
  };

  /** Takes a comment off the page: its pin, outline, note card and index row. */
  const drop = (c: Comment) => {
    const i = comments.indexOf(c);
    if (i >= 0) comments.splice(i, 1);
    if (!comments.some((o) => o.el === c.el)) resized?.unobserve(c.el);
    c.card.remove();
    c.item.remove();
    c.pin.remove();
    c.outline.remove();
  };

  /** The element a saved comment selector names, or null when it no longer exists. */
  const findSelector = (sel: string): Element | null => {
    try {
      if (sel === ":scope" || (root.id && sel === `#${root.id}`)) return root;
      const el = sel.startsWith(":scope") ? root.querySelector(sel) : doc.querySelector(sel);
      return el && (el === root || root.contains(el)) ? el : null;
    } catch {
      return null;
    }
  };

  win.addEventListener("resize", relayout);
  doc.addEventListener("transitionend", relayout);

  return {
    state: () =>
      comments.map((c) => {
        const at = c.el.closest<HTMLElement>("[data-choice]");
        const part = c.el.closest<HTMLElement>("[data-part]");
        return {
          selector: selectorFor(c.el, root),
          note: c.note,
          ...(c.carried ? { carried: true } : {}),
          ...(at && root.contains(at) ? { choice: at.dataset.choice! } : {}),
          ...(part && root.contains(part) && part.dataset.part ? { part: part.dataset.part } : {}),
        };
      }),
    relayout,
    add: (el, x, y) => {
      addComment(el, x, y);
    },
    apply: (raw, opts) => {
      // A restore replaces the comments on the page, as draw's apply does, so a second restore never doubles them.
      for (const c of [...comments]) drop(c);
      renumberComments();
      const saved = Array.isArray(raw.comments) ? raw.comments.slice(0, MAX_ENTRIES) : [];
      for (const c of saved) {
        if (!isRecord(c) || typeof c.selector !== "string" || typeof c.note !== "string") continue;
        const el = findSelector(c.selector);
        if (!el) continue;
        const box = el.getBoundingClientRect();
        const carried = opts.carried === true || c.carried === true;
        addComment(el, box.left + box.width / 2, box.top + box.height / 2, c.note, true, carried ? (opts.from ?? "the earlier version") : null);
      }
    },
  };
}
