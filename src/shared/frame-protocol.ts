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
  /** Sent with Accept recommended: the recommended choices, as they were, in one click. */
  acceptedDefault?: true;
  /** The lowest `data-confidence` on the screen's recommendation. */
  confidence?: "high" | "medium" | "low";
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
  | { vc: "screen"; type: "selection"; text: string; rect: SelectionRect | null }
  /** Accept recommended is offered: the screen marks a recommendation and has no required field, rank or slider. */
  | { vc: "screen"; type: "accept"; available: boolean }
  /** The layout the screen asks to open in (`data-layout` on an `.options`); sent when it loads, only when it asks. */
  | { vc: "screen"; type: "layout"; layout: OptionsLayoutName }
  /** The screen's first h1 or h2 text, for the pane toolbar's title; sent when it loads. */
  | { vc: "screen"; type: "title"; title: string }
  /** Ctrl+wheel (a trackpad pinch) in the frame: a step of zoom in (`dir` 1) or out (-1). */
  | { vc: "screen"; type: "zoom"; dir: 1 | -1 }
  /** Space held and the pointer dragged in the frame: the stage scrolls by this much. */
  | { vc: "screen"; type: "pan"; dx: number; dy: number };

/** The three modes a screen frame can be in. */
export const FRAME_MODES = ["comment", "draw", "edit"] as const;
export type FrameMode = (typeof FRAME_MODES)[number];

/** One mode at a time: the modes that turn off when `mode` turns on. The frame, the pane and a `vc mcp` card all follow this. */
export const exclusiveModes = (mode: FrameMode): FrameMode[] => FRAME_MODES.filter((m) => m !== mode);

/** How a screen's options sit: one per row (as written), side by side reflowed, or side by side scaled. */
export const OPTIONS_LAYOUTS = ["rows", "columns", "scaled"] as const;
export type OptionsLayoutName = (typeof OPTIONS_LAYOUTS)[number];

export type ParentMsg =
  | { vc: "parent"; type: "collect" }
  | { vc: "parent"; type: "comment-mode"; on: boolean }
  | { vc: "parent"; type: "draw-mode"; on: boolean; tool?: DrawTool }
  | { vc: "parent"; type: "edit-mode"; on: boolean }
  /** Set a design token; null puts back the screen's own value. */
  | { vc: "parent"; type: "set-token"; name: string; value: string | null }
  /**
   * The pane's viewport preset (null: fit) and theme, for the result and the `vc-theme-dark` class.
   * `host`: a `vc mcp` card's host set the theme, not the user, so the footer leaves it out.
   * `layout`: each `.options` as a grid of columns (the `vc-columns` class), its content reflowed
   * (`columns`) or its wide parts shrunk from their row-view width (`scaled`). A view only.
   */
  | { vc: "parent"; type: "view"; width: number | null; dark: boolean; host?: boolean; layout?: "columns" | "scaled" }
  /**
   * Picks to put back: saved before a reload, or (`carried`) sent on the earlier version `from`,
   * whose comments come back marked as carried over.
   */
  | { vc: "parent"; type: "restore"; state: ScreenState; from?: string; carried?: boolean }
  /** Pick the recommended choices, clear the others, and answer with `collected` marked `acceptedDefault`. */
  | { vc: "parent"; type: "accept-recommended" };

const FRAME_TYPES = new Set(["state", "collected", "event", "comment-mode", "draw-mode", "edit-mode", "tokens", "key", "selection", "accept", "layout", "title", "zoom", "pan"]);

/** The keydown a frame `key` message stands for, or null when a field is malformed. It carries no Ctrl or Cmd. */
export function frameKeyEvent(m: { key?: unknown; code?: unknown; shift?: unknown; alt?: unknown }): KeyboardEvent | null {
  if (typeof m.key !== "string" || typeof m.code !== "string" || m.key.length > 32 || m.code.length > 32) return null;
  return new KeyboardEvent("keydown", { key: m.key, code: m.code, shiftKey: m.shift === true, altKey: m.alt === true });
}

/**
 * Accept only messages whose source is the current screen frame's window, whose origin is the
 * screen's (`screenOrigin`), and whose type is a screen type. A frame that navigates keeps its
 * window on a new origin, so the window alone is not enough.
 */
export function screenMessage(e: MessageEvent, frame: Window | null | undefined, origin: string): FrameMsg | null {
  if (!frame || e.source !== frame || e.origin !== origin) return null;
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

export * from "./live-protocol";
import { checkAnnotation, isObj, LIVE_MAX_ANNOTATIONS, LIVE_MODES, str, type LiveAnnotation, type LiveMode } from "./live-protocol";

export type LiveMsg =
  /** The page loaded (or its URL changed): `load` is new on each load of the frame. */
  | { vc: "live"; type: "ready"; load: string; url: string; title: string }
  /** Every annotation of this load of the page, after each change. */
  | { vc: "live"; type: "annotations"; load: string; items: LiveAnnotation[] }
  | { vc: "live"; type: "mode"; mode: LiveMode | null; tool?: DrawTool }
  | { vc: "live"; type: "key"; key: string; code: string; shift: boolean; alt: boolean }
  /** Answer to live-match: the keys of the rows whose selector the picked element sits in (`el.closest`). */
  | { vc: "live"; type: "match"; pick: string; hits: string[] };

/** Rows a live-match may carry. */
export const LIVE_MATCH_MAX = 200;

export type LiveParentMsg =
  | { vc: "parent"; type: "live-mode"; mode: LiveMode | null; tool?: DrawTool }
  | { vc: "parent"; type: "view"; width: number | null; dark: boolean }
  /** Drop one annotation of this load (its × in the pane's queue). */
  | { vc: "parent"; type: "live-remove"; id: string }
  /** Sent: the frame clears its pins, boxes and picks. */
  | { vc: "parent"; type: "live-clear" }
  /** D7: test the element at `selector` against each row's selector, on the real DOM; the frame answers with `match`. */
  | { vc: "parent"; type: "live-match"; pick: string; selector: string; rows: { key: string; selector: string }[] };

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
      // Keep the items that pass; one bad item must not lose the user's other notes of this load.
      const items = d.items.map(checkAnnotation).filter((a): a is LiveAnnotation => Boolean(a));
      return { vc: "live", type: "annotations", load: d.load, items };
    }
    case "match":
      return str(d.pick, 100) && Array.isArray(d.hits) && d.hits.length <= LIVE_MATCH_MAX && d.hits.every((h) => str(h, 200))
        ? { vc: "live", type: "match", pick: d.pick, hits: d.hits as string[] }
        : null;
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
