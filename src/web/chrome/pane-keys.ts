import type { Hotkey } from "@tanstack/react-hotkeys";

// The pane's own keys: in the pane's hotkey scope, not app hotkeys, so they cannot be rebound. The
// shortcuts dialog lists them in a section of their own.

/** Live pane on and off. */
export const LIVE_KEY = "L";
/** The inbox list, while two or more screens wait. */
export const INBOX_KEY = "I";
/** Accept recommended (never from inside the screen frame, since it sends). */
export const ACCEPT_KEY = "Shift+R";
/** Grow the screen strip into the sheet, or shrink it back (screen view). */
export const SHEET_KEY = "S";
/** The Go to finder (screen view). A sequence: the screen frame passes one chord at a time, so not from there. */
export const FINDER_KEY: Hotkey = ["G", "S"];
/** Same timeout as the app's G G and G E. */
export const FINDER_TIMEOUT = 800;

/** What the shortcuts dialog lists under "Pane", in this order. */
export const PANE_KEYS: { key: Hotkey; name: string }[] = [
  { key: LIVE_KEY, name: "Show or hide the Live pane" },
  { key: INBOX_KEY, name: "Open the inbox list (two or more screens waiting)" },
  { key: ACCEPT_KEY, name: "Accept the recommendation and send (when the screen offers it)" },
  { key: SHEET_KEY, name: "Grow the screen strip into the sheet, or back" },
  { key: FINDER_KEY, name: "Go to a screen by name or number" },
];
