// Messages between the app (parent) and the sandboxed screen frame. The frame can only report
// screen state; nothing it sends reaches approvals, questions or the chat.

export type ScreenState = {
  choices: string[];
  fields: Record<string, string>;
  ranks: Record<string, string[]>;
  sliders: Record<string, number>;
  comments: { selector: string; note: string }[];
};

export type FrameMsg =
  | { vc: "screen"; type: "state"; state: ScreenState; summary: string }
  | { vc: "screen"; type: "collected"; state: ScreenState; summary: string }
  | { vc: "screen"; type: "event"; event: { type: string; [k: string]: unknown } }
  | { vc: "screen"; type: "comment-mode"; on: boolean };

export type ParentMsg = { vc: "parent"; type: "collect" } | { vc: "parent"; type: "comment-mode"; on: boolean };

const FRAME_TYPES = new Set(["state", "collected", "event", "comment-mode"]);

/** Accept only messages whose source is the current screen frame's window and whose type is a screen type. */
export function screenMessage(e: MessageEvent, frame: Window | null | undefined): FrameMsg | null {
  if (!frame || e.source !== frame) return null;
  const d = e.data as { vc?: unknown; type?: unknown } | null;
  if (!d || typeof d !== "object" || d.vc !== "screen" || typeof d.type !== "string" || !FRAME_TYPES.has(d.type)) return null;
  return d as FrameMsg;
}

export const SCREEN_SANDBOX = "allow-scripts";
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
