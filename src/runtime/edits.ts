// Edit mode: text Claude marks with data-editable becomes editable in place, and each change comes
// back as {selector, choice?, before, after}: exact copy for Claude to use, without a turn to ask for it.

import { MAX_ENTRIES, MAX_VALUE } from "../shared/limits";
import { isRecord, selectorFor, type RuntimeCtx } from "./dom";

export type TextEdit = { selector: string; choice?: string; before: string; after: string };

/** Most edits one result carries; the server checks the same number (CAPS.entries). */
export const MAX_EDITS = MAX_ENTRIES;

export type EditsHandle = {
  /** Elements the screen marks editable; Edit mode is offered only when there is one. */
  count: () => number;
  active: () => boolean;
  setActive: (on: boolean) => void;
  state: () => TextEdit[];
  apply: (raw: Record<string, unknown>) => void;
};

const textOf = (el: HTMLElement) => el.textContent ?? "";

export function installEdits(ctx: RuntimeCtx): EditsHandle {
  const { doc, root, report } = ctx;
  const editable = Array.from(root.querySelectorAll<HTMLElement>("[data-editable]"));
  /** The text each element had as Claude wrote it (or as a new version brought it). */
  const original = new Map(editable.map((el) => [el, textOf(el)]));
  let on = false;

  const mark = () => {
    for (const el of editable) el.toggleAttribute("data-vc-edited", textOf(el) !== original.get(el));
  };

  const setActive = (next: boolean) => {
    on = next && editable.length > 0;
    doc.body.classList.toggle("vc-editing", on);
    for (const el of editable) {
      // plaintext-only: pasted or typed text never brings markup into the screen.
      if (on) el.setAttribute("contenteditable", "plaintext-only");
      else el.removeAttribute("contenteditable");
    }
    if (!on && doc.activeElement instanceof HTMLElement && editable.includes(doc.activeElement)) doc.activeElement.blur();
  };

  for (const el of editable) {
    el.addEventListener("input", () => {
      // A contenteditable has no maxLength: the server refuses a longer text, so cut it here and keep the caret at the end.
      if (textOf(el).length > MAX_VALUE) {
        el.textContent = textOf(el).slice(0, MAX_VALUE);
        const sel = doc.getSelection();
        if (sel) {
          sel.selectAllChildren(el);
          sel.collapseToEnd();
        }
      }
      mark();
      report();
    });
    // Enter ends a one-line edit, as in a text field; Shift+Enter still breaks the line.
    el.addEventListener("keydown", (e) => {
      // In a button or link the browser takes Space to press it, and no space is typed: type it here.
      if (e.key === " " && on && el.closest("button, a, summary, label")) {
        e.preventDefault();
        doc.execCommand("insertText", false, " ");
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !/\n/.test(original.get(el) ?? "")) {
        e.preventDefault();
        el.blur();
      }
    });
  }

  const state = (): TextEdit[] =>
    editable
      .filter((el) => textOf(el) !== original.get(el))
      .slice(0, MAX_EDITS)
      .map((el) => {
        const choice = el.closest<HTMLElement>("[data-choice]")?.dataset.choice;
        return { selector: selectorFor(el, root), ...(choice ? { choice } : {}), before: (original.get(el) ?? "").slice(0, MAX_VALUE), after: textOf(el).slice(0, MAX_VALUE) };
      });

  /** Puts edits back (a reload, or the earlier version's edits on a new one) where the selector still finds editable text. */
  const apply = (raw: Record<string, unknown>) => {
    for (const el of editable) el.textContent = original.get(el) ?? "";
    const list = Array.isArray(raw.edits) ? raw.edits.slice(0, MAX_EDITS) : [];
    for (const e of list) {
      if (!isRecord(e) || typeof e.selector !== "string" || typeof e.after !== "string") continue;
      let el: Element | null = null;
      try {
        el = root.querySelector(e.selector);
      } catch {
        continue;
      }
      if (el instanceof HTMLElement && original.has(el)) el.textContent = e.after.slice(0, MAX_VALUE);
    }
    mark();
  };

  return { count: () => editable.length, active: () => on, setActive, state, apply };
}
