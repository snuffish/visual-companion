// What Claude gets about one element of the user's live app: enough to find it in the code.
import { LIVE_HTML_EXCERPT, type LiveElement, type SourceHint } from "../shared/frame-protocol";
import { selectorFor } from "./dom";

/** The computed styles Claude gets: colour, font, size and spacing. */
export const LIVE_STYLES = ["color", "background-color", "font-family", "font-size", "font-weight", "line-height", "width", "height", "padding", "margin", "border-radius", "display"] as const;

const MAX_DEPTH = 30;

/** `src/a.tsx:12:5` → file, line, column; a bare path is a file. */
function parseLocation(raw: string, via: string): SourceHint | null {
  const m = /^(.+?)(?::(\d+))?(?::(\d+))?$/.exec(raw.trim());
  if (!m || !m[1]) return null;
  return { file: m[1].slice(0, 500), via, ...(m[2] ? { line: Number(m[2]) } : {}), ...(m[3] ? { column: Number(m[3]) } : {}) };
}

type Fiber = { _debugSource?: { fileName?: unknown; lineNumber?: unknown; columnNumber?: unknown }; return?: Fiber | null };

/**
 * Where the element's code may be, when the page says: react-dev-inspector's `data-inspector-*`
 * attributes, a `data-source="file:line:col"`, or React's `_debugSource` on the element's fiber
 * (React 18 and earlier, development builds). The nearest element that carries one wins.
 */
export function sourceHint(el: Element): SourceHint | null {
  let depth = 0;
  for (let cur: Element | null = el; cur && depth < MAX_DEPTH; cur = cur.parentElement, depth++) {
    const path = cur.getAttribute("data-inspector-relative-path") ?? cur.getAttribute("data-inspector-path");
    if (path) {
      const line = Number(cur.getAttribute("data-inspector-line"));
      const column = Number(cur.getAttribute("data-inspector-column"));
      return { file: path.slice(0, 500), via: "data-inspector", ...(line ? { line } : {}), ...(column ? { column } : {}) };
    }
    const src = cur.getAttribute("data-source") ?? cur.getAttribute("data-sourcepos-file");
    if (src) {
      const hint = parseLocation(src, "data-source");
      if (hint) return hint;
    }
  }
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
  let fiber = key ? ((el as unknown as Record<string, Fiber>)[key] ?? null) : null;
  for (depth = 0; fiber && depth < MAX_DEPTH; fiber = fiber.return ?? null, depth++) {
    const s = fiber._debugSource;
    if (s && typeof s.fileName === "string" && s.fileName) {
      return {
        file: s.fileName.slice(0, 500),
        via: "react",
        ...(typeof s.lineNumber === "number" ? { line: s.lineNumber } : {}),
        ...(typeof s.columnNumber === "number" ? { column: s.columnNumber } : {}),
      };
    }
  }
  return null;
}

/** A selector from <body>, as Claude would write it: `body > main > h1:nth-of-type(2)` or `#save`. */
export function liveSelector(el: Element, body: Element): string {
  return selectorFor(el, body).replace(/^:scope(?= > |$)/, "body");
}

/** The element as Claude gets it: selector, text, an outerHTML excerpt, a few styles, and a source hint. */
export function describeElement(el: Element, body: Element): LiveElement {
  const win = el.ownerDocument.defaultView;
  const cs = win?.getComputedStyle(el);
  const styles: Record<string, string> = {};
  for (const name of LIVE_STYLES) {
    const v = cs?.getPropertyValue(name);
    if (v) styles[name] = v.slice(0, 200);
  }
  const html = el.outerHTML;
  const text = ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
  const source = sourceHint(el);
  return {
    selector: liveSelector(el, body).slice(0, 1000),
    text: text.length > 200 ? text.slice(0, 199) + "…" : text,
    html: html.length > LIVE_HTML_EXCERPT ? html.slice(0, LIVE_HTML_EXCERPT) + "…" : html,
    styles,
    ...(source ? { source } : {}),
  };
}
