// Messages between the app (parent) and the cross-origin screen frame. The frame can only report
// screen state; nothing it sends reaches approvals, questions or the chat. Selected text only
// reaches the composer when the user clicks Quote.

/** Most time between the two presses of Esc Esc, which leaves a text field (app and screen frame alike). */
export const DOUBLE_ESC_MS = 500;

/** Longest quote taken from a selection. */
export const QUOTE_MAX = 4000;

export type SelectionRect = { x: number; y: number; w: number; h: number };

/** How the pane edits a design token: a colour picker, a number with a unit, a font list, or text. */
export type TokenKind = "color" | "length" | "font" | "text";
/** A design token the screen declares in <style data-tokens>: its value now and as Claude wrote it. */
export type TokenInfo = { name: string; kind: TokenKind; value: string; initial: string };

/** Viewport presets of the pane, in CSS px; null fits the pane. */
export const VIEWPORTS = [null, 360, 768, 1280] as const;

export type ScreenState = {
  choices: string[];
  fields: Record<string, string>;
  ranks: Record<string, string[]>;
  sliders: Record<string, number>;
  /** `carried`: came over from the earlier version of the screen, and the user kept it. */
  /** `choice`/`part`: the option and the `data-part` the commented element sits in, if any. */
  comments: { selector: string; note: string; carried?: boolean; choice?: string; part?: string }[];
  /**
   * Boxes drawn on the screen: page coordinates in CSS px at viewport `width`, the note, and the
   * selectors of the elements the box covers. The server crops each box from a screenshot for Claude.
   */
  drawings?: Drawing[];
  /** Scoring matrix: choice value → criterion → score (1 to the scale), for options the user rated. */
  scores?: Record<string, Record<string, number>>;
  /** Mix and match: `data-part` name → the choice value whose version of that part the user wants. */
  mix?: Record<string, string>;
  /** Picked and recommended choice values → the option's title. */
  labels?: Record<string, string>;
  /** Choice values whose option carries `.recommended`. */
  recommended?: string[];
  /** The user looked at the mixed pick combined (Show combined) and sent it that way. */
  mixSeen?: boolean;
  /** Text the user changed in Edit mode: exact copy, with the text Claude wrote before it. */
  edits?: { selector: string; choice?: string; before: string; after: string }[];
  /** Design tokens the user changed in the Tokens panel: custom property → value. */
  tokens?: Record<string, string>;
  /** The pane's viewport preset in CSS px, when it was not "fit". */
  viewport?: number;
  /** "dark" when the user looked at the screen with the dark theme on. */
  theme?: "dark";
};

/** The tools of Draw mode. */
export const DRAW_TOOLS = ["box", "pen", "arrow"] as const;
export type DrawTool = (typeof DRAW_TOOLS)[number];

export type DrawPoint = [number, number];

/** An arrow from tail to head, with the selectors of the elements under each end. */
export type DrawArrow = { from: DrawPoint; to: DrawPoint; fromElement?: string; toElement?: string };

/**
 * A box, or with `kind: "mark"` pen strokes and arrows that share one note. A mark's x/y/w/h is the
 * outline box around its strokes and arrows.
 */
export type Drawing = {
  kind?: "mark";
  x: number;
  y: number;
  w: number;
  h: number;
  width: number;
  note: string;
  elements: string[];
  strokes?: DrawPoint[][];
  arrows?: DrawArrow[];
};

export type FrameMsg =
  | { vc: "screen"; type: "state"; state: ScreenState; summary: string }
  /** `combined`: the screen's markup with the mixed parts swapped into the pick, when the state says `mixSeen`. */
  | { vc: "screen"; type: "collected"; state: ScreenState; summary: string; combined?: string }
  | { vc: "screen"; type: "event"; event: { type: string; [k: string]: unknown } }
  | { vc: "screen"; type: "comment-mode"; on: boolean }
  | { vc: "screen"; type: "draw-mode"; on: boolean; tool?: DrawTool }
  /** The screen's design tokens, sent when it loads and after every change. */
  | { vc: "screen"; type: "tokens"; tokens: TokenInfo[] }
  /** Edit mode on or off; `available`: the screen marks text `data-editable`, so Edit is offered. */
  | { vc: "screen"; type: "edit-mode"; on: boolean; available?: boolean }
  /**
   * A key pressed in the frame that the frame did not use itself; never one held with Ctrl or Cmd.
   * The app lets only its view hotkeys act on it (see `frameKeyEvent`).
   */
  | { vc: "screen"; type: "key"; key: string; code: string; shift: boolean; alt: boolean }
  /** Text selected in the frame, with its box in frame coordinates; empty text when the selection ends. */
  | { vc: "screen"; type: "selection"; text: string; rect: SelectionRect | null };

export type ParentMsg =
  | { vc: "parent"; type: "collect" }
  | { vc: "parent"; type: "comment-mode"; on: boolean }
  | { vc: "parent"; type: "draw-mode"; on: boolean; tool?: DrawTool }
  | { vc: "parent"; type: "edit-mode"; on: boolean }
  /** Set a design token; null puts back the screen's own value. */
  | { vc: "parent"; type: "set-token"; name: string; value: string | null }
  /** The pane's viewport preset (null: fit) and theme, for the result and the `vc-theme-dark` class. */
  | { vc: "parent"; type: "view"; width: number | null; dark: boolean }
  /**
   * Picks to put back: saved before a reload, or (`carried`) sent on the earlier version `from`,
   * whose comments come back marked as carried over.
   */
  | { vc: "parent"; type: "restore"; state: ScreenState; from?: string; carried?: boolean };

const FRAME_TYPES = new Set(["state", "collected", "event", "comment-mode", "draw-mode", "edit-mode", "tokens", "key", "selection"]);

/** The keydown a frame `key` message stands for, or null when a field is malformed. It carries no Ctrl or Cmd. */
export function frameKeyEvent(m: { key?: unknown; code?: unknown; shift?: unknown; alt?: unknown }): KeyboardEvent | null {
  if (typeof m.key !== "string" || typeof m.code !== "string" || m.key.length > 32 || m.code.length > 32) return null;
  return new KeyboardEvent("keydown", { key: m.key, code: m.code, shiftKey: m.shift === true, altKey: m.alt === true });
}

/** Accept only messages whose source is the current screen frame's window and whose type is a screen type. */
export function screenMessage(e: MessageEvent, frame: Window | null | undefined): FrameMsg | null {
  if (!frame || e.source !== frame) return null;
  const d = e.data as { vc?: unknown; type?: unknown } | null;
  if (!d || typeof d !== "object" || d.vc !== "screen" || typeof d.type !== "string" || !FRAME_TYPES.has(d.type)) return null;
  return d as FrameMsg;
}

/**
 * Origin of a screen frame's URL. Screens load from the server's screen port, a different origin
 * from the app: that boundary isolates them, not a `sandbox` attribute, which the Claude desktop
 * app's browser refuses to load (2026-12-03).
 */
export function screenOrigin(url: string, base = typeof location === "undefined" ? "http://localhost" : location.href): string {
  return new URL(url, base).origin;
}

export const PREVIEW_SANDBOX = "";

/** Question previews: no scripts, no network, inline styles and data: images only. */
export function previewDoc(html: string): string {
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\">" +
    "<style>body{margin:0;padding:8px;font:12px system-ui,sans-serif;background:#fff;color:#1d1d1f}</style>" +
    `</head><body>${html}</body></html>`
  );
}

// ---- The Live pane: the user's own app, framed through the live port with the live runtime added.
// The app's scripts share the page with that runtime, so they could post these too; the pane accepts
// them only from the live frame's window and the live origin, and checks every field (`liveMessage`).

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

/** A comment pinned to an element, a drawn box or mark, or a picked element, on page `url`. */
export type LiveAnnotation =
  | { kind: "comment"; id: string; url: string; note: string; element: LiveElement }
  | { kind: "pick"; id: string; url: string; note: string; element: LiveElement }
  | { kind: "draw"; id: string; url: string; note: string; drawing: Drawing; elements: LiveElement[] };

export const LIVE_HTML_EXCERPT = 2048;
/** Annotations the pane queues before Send. */
export const LIVE_MAX_ANNOTATIONS = 50;

export type LiveMsg =
  /** The page loaded (or its URL changed): `load` is new on each load of the frame. */
  | { vc: "live"; type: "ready"; load: string; url: string; title: string }
  /** Every annotation of this load of the page, after each change. */
  | { vc: "live"; type: "annotations"; load: string; items: LiveAnnotation[] }
  | { vc: "live"; type: "mode"; mode: LiveMode | null; tool?: DrawTool }
  | { vc: "live"; type: "key"; key: string; code: string; shift: boolean; alt: boolean };

export type LiveParentMsg =
  | { vc: "parent"; type: "live-mode"; mode: LiveMode | null; tool?: DrawTool }
  | { vc: "parent"; type: "view"; width: number | null; dark: boolean }
  /** Drop one annotation of this load (its × in the pane's queue). */
  | { vc: "parent"; type: "live-remove"; id: string }
  /** Sent: the frame clears its pins, boxes and picks. */
  | { vc: "parent"; type: "live-clear" };

const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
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

function checkDrawing(v: unknown): Drawing | null {
  if (!isObj(v) || ![v.x, v.y, v.w, v.h, v.width].every(finite) || !str(v.note, 2000) || !Array.isArray(v.elements)) return null;
  const pts = (a: unknown): DrawPoint[] => (Array.isArray(a) ? a.filter((p): p is DrawPoint => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1])).slice(0, 200) : []);
  const d: Drawing = { x: v.x as number, y: v.y as number, w: v.w as number, h: v.h as number, width: v.width as number, note: v.note, elements: v.elements.filter((e): e is string => str(e, 1000)).slice(0, 20) };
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
  if (!isObj(v) || !str(v.id, 100) || !v.id || !str(v.url, 2000) || !str(v.note, 2000)) return null;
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

/**
 * A message from the live frame, checked against the protocol: its window must be the live frame's,
 * its origin the live port's, and every field the right type and size. Anything else is dropped.
 */
export function liveMessage(e: MessageEvent, frame: Window | null | undefined, liveOrigin: string): LiveMsg | null {
  if (!frame || e.source !== frame || e.origin !== liveOrigin) return null;
  const d = e.data as Record<string, unknown> | null;
  if (!isObj(d) || d.vc !== "live" || typeof d.type !== "string") return null;
  switch (d.type) {
    case "ready":
      return str(d.load, 100) && str(d.url, 2000) && str(d.title, 500) ? { vc: "live", type: "ready", load: d.load, url: d.url, title: d.title } : null;
    case "annotations": {
      if (!str(d.load, 100) || !Array.isArray(d.items) || d.items.length > LIVE_MAX_ANNOTATIONS) return null;
      const items = d.items.map(checkAnnotation);
      return items.every(Boolean) ? { vc: "live", type: "annotations", load: d.load, items: items as LiveAnnotation[] } : null;
    }
    case "mode": {
      const mode = d.mode === null || (LIVE_MODES as readonly unknown[]).includes(d.mode) ? (d.mode as LiveMode | null) : undefined;
      if (mode === undefined) return null;
      const tool = (DRAW_TOOLS as readonly unknown[]).includes(d.tool) ? (d.tool as DrawTool) : undefined;
      return { vc: "live", type: "mode", mode, ...(tool ? { tool } : {}) };
    }
    case "key":
      return str(d.key, 32) && str(d.code, 32) ? { vc: "live", type: "key", key: d.key, code: d.code, shift: d.shift === true, alt: d.alt === true } : null;
  }
  return null;
}
