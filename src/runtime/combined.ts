// The combined view of a mixed pick: "B, with C's header" shown in place, without a Claude turn.
// Each mixed [data-part] of the picked option is hidden and a copy of the other option's part takes
// its place. The copies come from the screen as Claude wrote it (before the runtime decorated it), so
// the combined markup sent to the server is Claude's own, with the parts swapped.

import type { RuntimeCtx } from "./dom";

export type CombinedHandle = {
  /** Re-applies the swap after the pick or the mix changed; also shows or hides the toggle. */
  refresh: (picked: string[], mix: Record<string, string> | undefined) => void;
  /** Handles a click on the toggle; returns true if it was one. */
  handleClick: (target: Element, e: Event) => boolean;
  /** True while the combined view is on and shows every mixed part. */
  seen: () => boolean;
  /** The screen's markup with the mixed parts swapped into the pick, while `seen()`. */
  html: () => string | null;
  setOn: (on: boolean) => void;
};

const partIn = (option: Element, part: string): HTMLElement | null =>
  Array.from(option.querySelectorAll<HTMLElement>("[data-part]")).find((el) => el.dataset.part === part && el.closest("[data-choice]") === option) ?? null;

/** A copy of a part for the pick: ids dropped, so selectors and labels stay unique. */
function copyOf(part: HTMLElement): HTMLElement {
  const copy = part.cloneNode(true) as HTMLElement;
  copy.removeAttribute("id");
  for (const el of Array.from(copy.querySelectorAll("[id]"))) el.removeAttribute("id");
  return copy;
}

/**
 * `pristine`: a copy of the screen root taken before any runtime code changed it. Options are matched
 * between it and the live root by their order, which the runtime never changes.
 */
export function installCombined(ctx: RuntimeCtx, pristine: HTMLElement, title: (choice: string) => string): CombinedHandle {
  const { doc, root, post, report } = ctx;
  const options = () => Array.from(root.querySelectorAll<HTMLElement>("[data-choice]"));
  const pristineOptions = () => Array.from(pristine.querySelectorAll<HTMLElement>("[data-choice]"));
  const pristineOf = (choice: string) => {
    const i = options().findIndex((el) => el.dataset.choice === choice);
    return i < 0 ? null : (pristineOptions()[i] ?? null);
  };

  let on = false;
  /** The pick the view was turned on for; another pick turns it off. Null until the next refresh. */
  let onPick: string | null = null;
  /** The pick and mix the view was built for, and whether every part found a place. */
  let built: { key: string; complete: boolean } | null = null;
  let current: { pick: string; mix: Record<string, string> } | null = null;

  const bar = doc.createElement("div");
  bar.className = "vc-combine-bar";
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "vc-combine";
  const note = doc.createElement("span");
  note.className = "vc-combine-note";
  bar.append(button, note);

  const undo = () => {
    for (const el of Array.from(root.querySelectorAll("[data-vc-combined]"))) el.remove();
    for (const el of Array.from(root.querySelectorAll("[data-vc-swapped]"))) el.removeAttribute("data-vc-swapped");
    built = null;
  };

  const build = (pick: string, mix: Record<string, string>) => {
    const option = options().find((el) => el.dataset.choice === pick);
    let complete = Boolean(option);
    for (const [part, from] of Object.entries(mix)) {
      const target = option && partIn(option, part);
      const source = pristineOf(from);
      const sourcePart = source && partIn(source, part);
      if (!target || !sourcePart) {
        complete = false;
        continue;
      }
      const copy = copyOf(sourcePart);
      copy.setAttribute("data-vc-combined", title(from));
      target.setAttribute("data-vc-swapped", "");
      target.insertAdjacentElement("afterend", copy);
    }
    return complete;
  };

  const show = () => {
    if (!current) {
      bar.remove();
      return;
    }
    const option = options().find((el) => el.dataset.choice === current!.pick);
    if (!option) return void bar.remove();
    // Under the option's text when it has the frame's content wrapper: an option is often a flex row.
    const host = option.querySelector<HTMLElement>(":scope > .content, :scope > .card-body") ?? option;
    if (bar.parentElement !== host) host.appendChild(bar);
    const what = Object.entries(current.mix)
      .map(([part, from]) => `${part} from ${title(from)}`)
      .join(", ");
    button.textContent = on ? "Show as written" : "Show combined";
    button.setAttribute("aria-pressed", String(on));
    button.title = on ? "Show the option as Claude wrote it" : `Show this option with the parts you took from other options: ${what}`;
    note.textContent = on ? (built?.complete ? `Combined: ${what}` : `Combined in part: ${what}. Some parts have no place in this option.`) : what;
  };

  const refresh = (picked: string[], mix: Record<string, string> | undefined) => {
    current = picked.length === 1 && mix && Object.keys(mix).length ? { pick: picked[0]!, mix } : null;
    if (on && (!current || (onPick !== null && onPick !== current.pick))) on = false;
    if (on && current) onPick = current.pick;
    const key = current && on ? JSON.stringify([current.pick, current.mix]) : null;
    if (built?.key !== key) {
      undo();
      if (key && current) built = { key, complete: build(current.pick, current.mix) };
    }
    show();
  };

  /** Turns the view on or off; it stays on only while there is a single pick with something mixed in. */
  const setOn = (next: boolean) => {
    on = next;
    onPick = null;
    report();
  };

  const handleClick = (target: Element, e: Event): boolean => {
    if (!button.contains(target)) return false;
    e.preventDefault();
    e.stopPropagation();
    setOn(!on);
    post({ vc: "screen", type: "event", event: { type: "combined", on } });
    return true;
  };

  const seen = () => on && Boolean(built?.complete);

  const html = (): string | null => {
    if (!seen() || !current) return null;
    const copy = pristine.cloneNode(true) as HTMLElement;
    const opts = Array.from(copy.querySelectorAll<HTMLElement>("[data-choice]"));
    const option = opts.find((el) => el.dataset.choice === current!.pick);
    if (!option) return null;
    for (const [part, from] of Object.entries(current.mix)) {
      const target = partIn(option, part);
      const source = opts.find((el) => el.dataset.choice === from);
      const sourcePart = source && partIn(source, part);
      if (target && sourcePart) target.replaceWith(copyOf(sourcePart));
    }
    option.classList.add("selected");
    return copy.innerHTML;
  };

  return { refresh, handleClick, seen, html, setOn };
}
