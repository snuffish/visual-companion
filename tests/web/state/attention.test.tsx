// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_USAGE, type Card, type ScreenCard } from "../../../src/shared/protocol";
import { App } from "../../../src/web/App";
import { AlertsToggle } from "../../../src/web/chrome/AlertsToggle";
import { ALERTS_KEY, titleWith, useAttention } from "../../../src/web/state/attention";
import { initialState, reduce, type Action, type State } from "../../../src/web/state/state";

const TITLE = "Visual Companion";
let hidden = false;

beforeAll(() => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});
afterAll(() => {
  delete (document as { hidden?: boolean }).hidden;
});
beforeEach(() => {
  hidden = false;
  document.title = TITLE;
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubNotification(permission: NotificationPermission = "granted") {
  const made: { title: string; body?: string; close: () => void; onclick: (() => void) | null }[] = [];
  const N = vi.fn(function (this: (typeof made)[number], title: string, opts?: { body?: string }) {
    this.title = title;
    this.body = opts?.body;
    this.close = vi.fn();
    this.onclick = null;
    made.push(this);
  }) as unknown as { permission: NotificationPermission; requestPermission: ReturnType<typeof vi.fn> };
  N.permission = permission;
  N.requestPermission = vi.fn(async () => {
    N.permission = "granted";
    return "granted";
  });
  vi.stubGlobal("Notification", N);
  return { N, made };
}

function stubAudio() {
  const tones = vi.fn();
  const param = { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
  const Ctx = vi.fn(function (this: Record<string, unknown>) {
    this.currentTime = 0;
    this.destination = {};
    this.resume = vi.fn(async () => {});
    this.close = vi.fn(async () => {});
    this.createGain = () => ({ gain: param, connect: vi.fn() });
    this.createOscillator = () => ({ type: "", frequency: param, connect: vi.fn(), start: tones, stop: vi.fn() });
  });
  vi.stubGlobal("AudioContext", Ctx);
  return { Ctx, tones };
}

const optIn = (notify = true, sound = true) => localStorage.setItem(ALERTS_KEY, JSON.stringify({ notify, sound }));

const approval = (id: string): Card => ({ id, kind: "approval", tool: "Bash", detail: "npm test", rule: null });
const shot = (id: string): ScreenCard => ({ id, file: `${id}.html`, index: 1, total: 1, url: `/cap/x/${id}.html` });

const hello = (over: Record<string, unknown> = {}) =>
  ({
    type: "hello",
    context: { cwd: "/r", forkOf: null, sessionId: null },
    auth: "subscription",
    threadId: "t1",
    messages: [],
    cards: [],
    openScreens: [],
    busy: false,
    handover: null,
    stopped: false,
    usage: EMPTY_USAGE,
    ...over,
  }) as Action;

/** Drives the hook with reducer states, the way App does. */
function harness(ready = true) {
  let s: State = initialState;
  const hook = renderHook(({ state, ready }: { state: State; ready: boolean }) => useAttention(state, ready), {
    initialProps: { state: s, ready: false },
  });
  const apply = (...actions: Action[]) => {
    for (const a of actions) s = reduce(s, a);
    hook.rerender({ state: s, ready: ready && s.hellos > 0 });
  };
  return { apply };
}

const show = () =>
  act(() => {
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
  });

describe("titleWith", () => {
  it("adds, replaces and removes the count prefix", () => {
    expect(titleWith(2, TITLE)).toBe(`(2) ${TITLE}`);
    expect(titleWith(3, `(2) ${TITLE}`)).toBe(`(3) ${TITLE}`);
    expect(titleWith(0, `(3) ${TITLE}`)).toBe(TITLE);
  });
});

describe("useAttention", () => {
  it("fires for a new card while the tab is hidden: title, notification and tone", () => {
    const { made } = stubNotification();
    const { tones } = stubAudio();
    optIn();
    const h = harness();
    h.apply(hello());
    hidden = true;
    h.apply({ type: "card", card: approval("a1") });
    expect(document.title).toBe(`(1) ${TITLE}`);
    expect(made).toHaveLength(1);
    expect(made[0]!.body).toMatch(/approval/);
    expect(tones).toHaveBeenCalledTimes(1);
  });

  it("does nothing while the tab is visible", () => {
    const { made } = stubNotification();
    const { tones } = stubAudio();
    optIn();
    const h = harness();
    h.apply(hello());
    h.apply({ type: "card", card: approval("a1") }, { type: "screen", screen: shot("s1") }, { type: "busy", busy: true });
    h.apply({ type: "busy", busy: false });
    expect(document.title).toBe(TITLE);
    expect(made).toHaveLength(0);
    expect(tones).not.toHaveBeenCalled();
  });

  it("does not alert for the cards, screens and finished turn a hello replays", () => {
    const { made } = stubNotification();
    optIn(true, false);
    hidden = true;
    const h = harness();
    h.apply(hello({ cards: [approval("a1")], screen: shot("s1"), screens: [shot("s1")], busy: true }));
    // A later hello (session switch) carrying new state, with the turn now over: still a replay.
    h.apply(hello({ threadId: "t2", cards: [approval("a2")], screen: shot("s2"), busy: false }));
    expect(document.title).toBe(TITLE);
    expect(made).toHaveLength(0);
  });

  it("does not alert across a reconnect, then alerts for what is really new", () => {
    const { made } = stubNotification();
    optIn(true, false);
    const h = harness();
    h.apply(hello({ cards: [approval("a1")], busy: true }));
    hidden = true;
    // The socket drops; while offline a card was added and the turn ended. The reconnect's hello carries both.
    h.apply({ type: "connected", connected: false, failures: 1 });
    h.apply({ type: "connected", connected: true, failures: 0 });
    h.apply(hello({ cards: [approval("a1"), approval("a2")], busy: false }));
    expect(document.title).toBe(TITLE);
    expect(made).toHaveLength(0);

    h.apply({ type: "card", card: approval("a3") });
    expect(document.title).toBe(`(1) ${TITLE}`);
    expect(made).toHaveLength(1);
  });

  it("counts a new screen, a finished turn and an error, then clears the count when the tab is shown", () => {
    stubNotification();
    const h = harness();
    h.apply(hello(), { type: "busy", busy: true });
    hidden = true;
    h.apply({ type: "screen", screen: shot("s1") });
    expect(document.title).toBe(`(1) ${TITLE}`);
    h.apply({ type: "busy", busy: false });
    expect(document.title).toBe(`(2) ${TITLE}`);
    h.apply({ type: "error", message: "Boom" });
    expect(document.title).toBe(`(3) ${TITLE}`);
    // The same screen again is not new.
    h.apply({ type: "screen", screen: shot("s1") });
    expect(document.title).toBe(`(3) ${TITLE}`);

    show();
    expect(document.title).toBe(TITLE);
    hidden = true;
    h.apply({ type: "card", card: approval("a1") });
    expect(document.title).toBe(`(1) ${TITLE}`);
  });

  it("does not count a stop as a finished turn", () => {
    const h = harness();
    h.apply(hello(), { type: "busy", busy: true });
    hidden = true;
    h.apply({ type: "server-stopped" } as Action);
    expect(document.title).toBe(TITLE);
  });

  it("sends no notification or tone unless opted in, and none before the first hello", () => {
    const { made } = stubNotification();
    const { tones } = stubAudio();
    hidden = true;
    const h = harness();
    h.apply({ type: "card", card: approval("early") });
    expect(document.title).toBe(TITLE);
    h.apply(hello());
    h.apply({ type: "card", card: approval("a1") });
    expect(document.title).toBe(`(1) ${TITLE}`);
    expect(made).toHaveLength(0);
    expect(tones).not.toHaveBeenCalled();
  });

  it("sends no notification when permission is not granted", () => {
    const { made } = stubNotification("denied");
    optIn(true, false);
    const h = harness();
    h.apply(hello());
    hidden = true;
    h.apply({ type: "card", card: approval("a1") });
    expect(made).toHaveLength(0);
    expect(document.title).toBe(`(1) ${TITLE}`);
  });

  it("does not throw without Notification or AudioContext", () => {
    vi.stubGlobal("Notification", undefined);
    vi.stubGlobal("AudioContext", undefined);
    optIn();
    const h = harness();
    h.apply(hello());
    hidden = true;
    expect(() => h.apply({ type: "card", card: approval("a1") })).not.toThrow();
    expect(document.title).toBe(`(1) ${TITLE}`);
  });

  it("focuses the tab when the notification is clicked", () => {
    const { made } = stubNotification();
    optIn(true, false);
    const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
    const h = harness();
    h.apply(hello());
    hidden = true;
    h.apply({ type: "card", card: approval("a1") });
    made[0]!.onclick!();
    expect(focus).toHaveBeenCalled();
    expect(made[0]!.close).toHaveBeenCalled();
  });
});

describe("AlertsToggle", () => {
  it("asks for notification permission only when the user turns it on, and remembers the choice", async () => {
    const { N } = stubNotification("default");
    render(<AlertsToggle />);
    expect(N.requestPermission).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Alerts" }));
    expect(N.requestPermission).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Desktop notification"));
    });
    expect(N.requestPermission).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(ALERTS_KEY)!)).toEqual({ notify: true, sound: false });
    expect((screen.getByLabelText("Desktop notification") as HTMLInputElement).checked).toBe(true);
  });

  it("names its state in words, not an emoji, and keeps the name Alerts", async () => {
    stubNotification("granted");
    render(<AlertsToggle />);
    const trigger = screen.getByRole("button", { name: "Alerts" });
    expect(trigger.textContent).toBe("Alerts off");
    fireEvent.click(trigger);
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Sound"));
    });
    expect(screen.getByRole("button", { name: "Alerts" }).textContent).toBe("Alerts on");
  });

  it("turns sound on with a sample tone", () => {
    const { tones } = stubAudio();
    render(<AlertsToggle />);
    fireEvent.click(screen.getByRole("button", { name: "Alerts" }));
    fireEvent.click(screen.getByLabelText("Sound"));
    expect(tones).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(ALERTS_KEY)!)).toEqual({ notify: false, sound: true });
  });

  it("disables the notification switch where there is no Notification", () => {
    vi.stubGlobal("Notification", undefined);
    render(<AlertsToggle />);
    fireEvent.click(screen.getByRole("button", { name: "Alerts" }));
    expect((screen.getByLabelText("Desktop notification") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/no desktop notifications/)).toBeTruthy();
  });
});

describe("alerts in the app", () => {
  const tick = (ms = 10) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

  function fakeSocket() {
    let push: (m: unknown) => void = () => {};
    const ws = vi.fn(function (this: Record<string, unknown>) {
      this.readyState = 1;
      this.send = () => {};
      this.close = () => {};
      push = (m) => (this.onmessage as (e: { data: string }) => void)({ data: JSON.stringify(m) });
      setTimeout(() => (this.onopen as () => void)?.());
    });
    vi.stubGlobal("WebSocket", Object.assign(ws, { OPEN: 1 }));
    return { push: (m: unknown) => act(() => push(m)) };
  }

  it("counts a card in the title of a hidden tab, not the hello's replay, and has the bell in the bar", async () => {
    const sock = fakeSocket();
    render(<App />);
    await tick();
    hidden = true;
    await sock.push(hello({ cards: [approval("a1")] }));
    expect(document.title).toBe(TITLE);
    await sock.push({ type: "card", card: approval("a2") });
    expect(document.title).toBe(`(1) ${TITLE}`);
    // Alerts live in the ⋯ menu, in the strip and in the drawer header.
    expect(screen.getAllByRole("button", { name: "More" }).length).toBeGreaterThan(0);
    show();
    expect(document.title).toBe(TITLE);
  });
});
