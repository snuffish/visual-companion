import type { Hotkey } from "@tanstack/react-hotkeys";

// The pane's own keys: in the pane's hotkey scope, not app hotkeys, so they cannot be rebound. The
// shortcuts dialog lists them in a section of their own.

/** Live pane on and off. */
export const LIVE_KEY = "L";
/** The inbox list, while two or more screens wait. */
export const INBOX_KEY = "I";
/** Accept recommended (never from inside the screen frame, since it sends). */
export const ACCEPT_KEY = "Shift+R";

/** What the shortcuts dialog lists under "Pane", in this order. */
export const PANE_KEYS: { key: Hotkey; name: string }[] = [
  { key: LIVE_KEY, name: "Show or hide the Live pane" },
  { key: INBOX_KEY, name: "Open the inbox list (two or more screens waiting)" },
  { key: ACCEPT_KEY, name: "Accept the recommendation and send (when the screen offers it)" },
];
