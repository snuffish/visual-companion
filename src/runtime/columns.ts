// The pane's options layout: rows (the screen as written), columns (each `.options` as a grid, its
// content reflowed to the column), or scaled (columns, with each option's wide parts laid out at their
// row-view width and shrunk with CSS zoom, so a mockup keeps its layout instead of reflowing).

import { OPTIONS_LAYOUTS, type OptionsLayoutName } from "../shared/frame-protocol";

export type OptionsLayout = "columns" | "scaled";

/** The layout the screen asks to open in: `data-layout` on its first `.options` that has one. */
export function askedLayout(root: ParentNode): OptionsLayoutName | null {
  const v = root.querySelector(".options[data-layout]")?.getAttribute("data-layout")?.trim().toLowerCase();
  return (OPTIONS_LAYOUTS as readonly string[]).includes(v ?? "") ? (v as OptionsLayoutName) : null;
}

/** An option's text, kept at its own size; everything else in the option may be scaled. */
const TEXT = "h1, h2, h3, h4, h5, h6, p, .letter, .recommended";

/** The parts of each option that may be scaled: the children of its `.content` (or of the option) that are not text or vc's own. */
function parts(doc: Document): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const option of Array.from(doc.querySelectorAll<HTMLElement>(".options > .option"))) {
    const box = option.querySelector<HTMLElement>(":scope > .content") ?? option;
    for (const child of Array.from(box.children) as HTMLElement[]) {
      if (child.matches(TEXT) || child.classList.contains("content")) continue;
      if (Array.from(child.classList).some((c) => c.startsWith("vc-"))) continue;
      out.push(child);
    }
  }
  return out;
}

/** The width a child of `el` has to fill: its content box. */
function inner(el: HTMLElement): number {
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
  return el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
}

export function installColumns(doc: Document, relayout: () => void) {
  const html = doc.documentElement;
  let layout: OptionsLayout | null = null;
  /** Scaled parts and their own inline width, max-width and zoom, put back when the layout changes. */
  const scaled = new Map<HTMLElement, [string, string, string]>();

  const apply = () => {
    for (const [el, [width, maxWidth, zoom]] of scaled) {
      el.style.width = width;
      el.style.maxWidth = maxWidth;
      el.style.zoom = zoom;
      el.removeAttribute("data-vc-scaled");
    }
    scaled.clear();
    html.classList.toggle("vc-columns", layout !== null);
    if (layout === "scaled") {
      // Measure each part as the row view lays it out, then the room its column gives it.
      html.classList.remove("vc-columns");
      const list = parts(doc);
      const rowWidths = list.map((el) => el.getBoundingClientRect().width);
      html.classList.add("vc-columns");
      const room = list.map((el) => (el.parentElement ? inner(el.parentElement) : 0));
      list.forEach((el, i) => {
        const w = rowWidths[i]!;
        const r = room[i]!;
        if (!(w > 0 && r > 0 && w > r + 1)) return;
        scaled.set(el, [el.style.width, el.style.maxWidth, el.style.zoom]);
        el.style.width = `${w}px`;
        el.style.maxWidth = "none";
        el.style.zoom = String(r / w);
        el.setAttribute("data-vc-scaled", "");
      });
    }
    relayout();
  };

  // The pane or viewport changed width: the row widths and the columns change with it.
  let lastWidth = html.clientWidth;
  let queued = false;
  const RO = doc.defaultView?.ResizeObserver;
  if (RO) {
    new RO(() => {
      if (layout !== "scaled" || html.clientWidth === lastWidth || queued) return;
      queued = true;
      doc.defaultView!.requestAnimationFrame(() => {
        queued = false;
        lastWidth = html.clientWidth;
        apply();
      });
    }).observe(html);
  }

  return {
    set(next: OptionsLayout | null) {
      if (next === layout) return;
      layout = next;
      lastWidth = html.clientWidth;
      apply();
    },
  };
}
