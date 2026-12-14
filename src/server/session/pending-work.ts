import type { Asker } from "../../shared/protocol.js";
import type { CancelReason } from "../screens/screen-log.js";

/** A session event that ends what the user has not answered yet: permission cards and waiting screens. */
export type PendingEvent = "tab-lost" | "switch" | "interrupt" | "back-to-cli" | "stopped";

type ScreenCancel = { keepDetached?: boolean; only?: (a: Asker) => boolean };

/**
 * What each event does to pending work, in one place.
 * `cards`: the deny message Claude gets for each open permission card.
 * `screens`: which waiting screens close. `restorable`: whether the screens come back after a restart.
 */
export const PENDING_POLICY: Record<PendingEvent, { cards: string; screens: ScreenCancel; restorable: boolean }> = {
  "tab-lost": { cards: "The browser tab was closed before the user answered.", screens: {}, restorable: true },
  switch: { cards: "The user switched to another session.", screens: {}, restorable: true },
  // A screen no tool call waits for (wait: false, or brought back) is not part of the turn. A subagent's
  // screens close when the tracker reports it ended (a background one goes on); `vc show`'s is another session's.
  interrupt: { cards: "The user stopped the turn.", screens: { keepDetached: true, only: (a) => a.kind === "main" }, restorable: false },
  "back-to-cli": { cards: "The user went back before answering.", screens: {}, restorable: false },
  stopped: { cards: "The app stopped.", screens: {}, restorable: true },
};

/** Whether a screen cancelled for this reason waits again after a restart: only when the user did not choose to end it. */
export const isRestorable = (reason: CancelReason | undefined): boolean => reason !== undefined && reason in PENDING_POLICY && PENDING_POLICY[reason as PendingEvent].restorable;

/** Ends the pending cards and screens for `event`; how many of each closed. */
export function settle(
  event: PendingEvent,
  cards: { cancelAll(reason: string): number },
  screens: { cancel(reason: CancelReason, opts?: ScreenCancel): number },
): { denied: number; cancelled: number } {
  const p = PENDING_POLICY[event];
  return { denied: cards.cancelAll(p.cards), cancelled: screens.cancel(event, p.screens) };
}
