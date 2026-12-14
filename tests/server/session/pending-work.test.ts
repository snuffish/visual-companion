import { describe, expect, it } from "vitest";
import { isRestorable, PENDING_POLICY, settle, type PendingEvent } from "../../../src/server/session/pending-work.js";
import type { CancelReason } from "../../../src/server/screens/screen-log.js";

describe("pending-work policy", () => {
  it.each<[PendingEvent, boolean]>([
    ["tab-lost", true],
    ["switch", true],
    ["stopped", true],
    ["interrupt", false],
    ["back-to-cli", false],
  ])("%s: screens restorable after a restart = %s", (event, restorable) => {
    expect(PENDING_POLICY[event].restorable).toBe(restorable);
    expect(isRestorable(event)).toBe(restorable);
  });

  it("never restores a screen the caller or a subagent ended, or one closed with no reason", () => {
    for (const r of ["caller-gone", "subagent-ended", undefined] as (CancelReason | undefined)[]) expect(isRestorable(r)).toBe(false);
  });

  it("denies the cards with the event's message and cancels the screens under the event's name", () => {
    const calls: unknown[] = [];
    const out = settle(
      "back-to-cli",
      { cancelAll: (m) => (calls.push(["cards", m]), 2) },
      { cancel: (r, o) => (calls.push(["screens", r, o]), 1) },
    );
    expect(out).toEqual({ denied: 2, cancelled: 1 });
    expect(calls).toEqual([
      ["cards", "The user went back before answering."],
      ["screens", "back-to-cli", {}],
    ]);
  });

  it("interrupt closes only main's waiting screens and keeps detached ones", () => {
    const { screens } = PENDING_POLICY.interrupt;
    expect(screens.keepDetached).toBe(true);
    expect(screens.only?.({ kind: "main" } as never)).toBe(true);
    expect(screens.only?.({ kind: "subagent", id: "a" } as never)).toBe(false);
  });
});
