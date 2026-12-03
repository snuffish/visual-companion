// Messages between the app (parent) and the cross-origin screen frame. The frame can only report
// screen state; nothing it sends reaches approvals, questions or the chat. Selected text only
// reaches the composer when the user clicks Quote.

/** Longest quote taken from a selection. */
export const QUOTE_MAX = 4000;

export type SelectionRect = { x: number; y: number; w: number; h: number };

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
};

export type Drawing = { x: number; y: number; w: number; h: number; width: number; note: string; elements: string[] };

export type FrameMsg =
  | { vc: "screen"; type: "state"; state: ScreenState; summary: string }
  | { vc: "screen"; type: "collected"; state: ScreenState; summary: string }
  | { vc: "screen"; type: "event"; event: { type: string; [k: string]: unknown } }
  | { vc: "screen"; type: "comment-mode"; on: boolean }
  | { vc: "screen"; type: "draw-mode"; on: boolean }
  /** Text selected in the frame, with its box in frame coordinates; empty text when the selection ends. */
  | { vc: "screen"; type: "selection"; text: string; rect: SelectionRect | null };

export type ParentMsg =
  | { vc: "parent"; type: "collect" }
  | { vc: "parent"; type: "comment-mode"; on: boolean }
  | { vc: "parent"; type: "draw-mode"; on: boolean }
  /**
   * Picks to put back: saved before a reload, or (`carried`) sent on the earlier version `from`,
   * whose comments come back marked as carried over.
   */
  | { vc: "parent"; type: "restore"; state: ScreenState; from?: string; carried?: boolean };

const FRAME_TYPES = new Set(["state", "collected", "event", "comment-mode", "draw-mode", "selection"]);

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
