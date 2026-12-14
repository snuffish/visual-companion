// The Live pane's annotations: what the live frame reports and the server checks again before Send.
// No DOM types here: the server imports this file (frame-protocol.ts re-exports it for the web side).

/** The live frame's tools: Comment (C), Draw (D), Pick (P). */
export const LIVE_MODES = ["comment", "draw", "pick"] as const;
export type LiveMode = (typeof LIVE_MODES)[number];

/** Where an element's code may be: a dev-tool attribute or React's debug source, as the page carries it. */
export type SourceHint = { file: string; line?: number; column?: number; via: string };

/** One element the user annotated in the live app: what Claude needs to find it in the code. */
export type LiveElement = {
  selector: string;
  /** Its visible text, cut to 200 characters. */
  text: string;
  /** Its outerHTML, cut to LIVE_HTML_EXCERPT characters. */
  html: string;
  /** A few computed styles: colour, background, font, size and spacing. */
  styles: Record<string, string>;
  source?: SourceHint;
};

/** A drawn box or mark, as frame-protocol's Drawing (page coordinates at viewport `width`). */
export type LivePoint = [number, number];
export type LiveDrawing = {
  kind?: "mark";
  x: number;
  y: number;
  w: number;
  h: number;
  width: number;
  note: string;
  elements: string[];
  strokes?: LivePoint[][];
  arrows?: { from: LivePoint; to: LivePoint; fromElement?: string; toElement?: string }[];
};

/** A comment pinned to an element, a drawn box or mark, or a picked element, on page `url`. */
export type LiveAnnotation =
  | { kind: "comment"; id: string; url: string; note: string; element: LiveElement }
  | { kind: "pick"; id: string; url: string; note: string; element: LiveElement }
  | { kind: "draw"; id: string; url: string; note: string; drawing: LiveDrawing; elements: LiveElement[] };

export const LIVE_HTML_EXCERPT = 2048;
/** Annotations the pane queues before Send. */
export const LIVE_MAX_ANNOTATIONS = 50;
/** The longest page URL and note a frame may post; the runtime cuts to these before posting. */
export const LIVE_URL_MAX = 2000;
export const LIVE_NOTE_MAX = 2000;

export const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
export const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function checkElement(v: unknown): LiveElement | null {
  if (!isObj(v) || !str(v.selector, 1000) || !str(v.text, 400) || !str(v.html, LIVE_HTML_EXCERPT + 16) || !isObj(v.styles)) return null;
  const styles: Record<string, string> = {};
  for (const [k, s] of Object.entries(v.styles).slice(0, 16)) if (str(k, 40) && str(s, 200)) styles[k] = s;
  const out: LiveElement = { selector: v.selector, text: v.text, html: v.html, styles };
  const s = v.source;
  if (isObj(s) && str(s.file, 500) && s.file && str(s.via, 40)) {
    out.source = { file: s.file, via: s.via, ...(finite(s.line) ? { line: Math.round(s.line) } : {}), ...(finite(s.column) ? { column: Math.round(s.column) } : {}) };
  }
  return out;
}

function checkDrawing(v: unknown): LiveDrawing | null {
  if (!isObj(v) || ![v.x, v.y, v.w, v.h, v.width].every(finite) || !str(v.note, LIVE_NOTE_MAX) || !Array.isArray(v.elements)) return null;
  const pts = (a: unknown): LivePoint[] => (Array.isArray(a) ? a.filter((p): p is LivePoint => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1])).slice(0, 200) : []);
  const d: LiveDrawing = { x: v.x as number, y: v.y as number, w: v.w as number, h: v.h as number, width: v.width as number, note: v.note, elements: v.elements.filter((e): e is string => str(e, 1000)).slice(0, 20) };
  if (v.kind === "mark") {
    d.kind = "mark";
    d.strokes = Array.isArray(v.strokes) ? v.strokes.slice(0, 12).map(pts) : [];
    d.arrows = Array.isArray(v.arrows)
      ? v.arrows
          .filter(isObj)
          .slice(0, 12)
          .flatMap((a) => {
            const [from] = pts([a.from]);
            const [to] = pts([a.to]);
            return from && to ? [{ from, to, ...(str(a.fromElement, 1000) ? { fromElement: a.fromElement } : {}), ...(str(a.toElement, 1000) ? { toElement: a.toElement } : {}) }] : [];
          })
      : [];
  }
  return d;
}

/** One annotation as the frame sent it, every field checked; null when anything is off. */
export function checkAnnotation(v: unknown): LiveAnnotation | null {
  if (!isObj(v) || !str(v.id, 100) || !v.id || !str(v.url, LIVE_URL_MAX) || !str(v.note, LIVE_NOTE_MAX)) return null;
  const base = { id: v.id, url: v.url, note: v.note };
  if (v.kind === "comment" || v.kind === "pick") {
    const element = checkElement(v.element);
    return element ? { kind: v.kind, ...base, element } : null;
  }
  if (v.kind === "draw") {
    const drawing = checkDrawing(v.drawing);
    if (!drawing || !Array.isArray(v.elements)) return null;
    const elements = v.elements.slice(0, 8).map(checkElement);
    return elements.every(Boolean) ? { kind: "draw", ...base, drawing, elements: elements as LiveElement[] } : null;
  }
  return null;
}
