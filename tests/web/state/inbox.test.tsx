// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../src/web/App";
import { initialState, reduce, type State } from "../../../src/web/state/state";
import { age, askerTag } from "../../../src/web/panes/Inbox";
import type { ScreenCard, ServerMsg } from "../../../src/shared/protocol";
import { screenDraftKey } from "../../../src/web/state/screen-draft";
import { settle } from "@ui-sdk/core/testing";
import "../setup-ui-sdk";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => sessionStorage.clear());

const card = (id: string, openedAt: number, asker: ScreenCard["asker"] = { kind: "main" }): ScreenCard => ({
  id,
  file: `${id}.html`,
  index: 1,
  total: 1,
  url: `http://127.0.0.1:5001/cap/c/${id}`,
  asker,
  openedAt,
});
const helloMsg = (openScreens: ScreenCard[] = []) =>
  ({ type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t1", messages: [], cards: [], openScreens, busy: false, handover: null, stopped: false }) as unknown as ServerMsg;
const run = (msgs: Parameters<typeof reduce>[1][], s: State = initialState) => msgs.reduce(reduce, s);

describe("inbox state (D4)", () => {
  it("the first screen takes the pane; a later one waits as `arrived` for the app to decide", () => {
    const a = card("a", 1);
    const b = card("b", 2, { kind: "subagent", id: "t", label: "Explore" });
    const s = run([helloMsg(), { type: "screen", screen: a }, { type: "screen", screen: b }]);
    expect(s.screen?.id).toBe("a");
    expect(s.inbox.map((c) => c.id)).toEqual(["a", "b"]);
    expect(s.arrived).toEqual({ id: "b", n: 1 });
    expect(reduce(s, { type: "view-screen", id: "b" }).screen?.id).toBe("b");
  });

  it("after Send the next screen in inbox order opens; the last one stays dimmed as sent", () => {
    const s = run([helloMsg([card("b", 2), card("a", 1)])]);
    expect(s.screen?.id).toBe("a");
    const s2 = reduce(s, { type: "screen-closed", id: "a", status: "sent" });
    expect(s2.screen?.id).toBe("b");
    expect(s2.sentScreen).toBeNull();
    const s3 = reduce(s2, { type: "screen-closed", id: "b", status: "sent" });
    expect(s3.screen).toBeNull();
    expect(s3.sentScreen?.id).toBe("b");
  });

  it("a superseded screen leaves the pane for its new version, not the next in the inbox", () => {
    const s = run([helloMsg([card("a", 1), card("b", 2)]), { type: "screen-closed", id: "a", status: "superseded" }]);
    expect(s.screen).toBeNull();
    const s2 = reduce(s, { type: "screen", screen: card("a2", 3) });
    expect(s2.screen?.id).toBe("a2");
  });

  it("names the asker and the wait", () => {
    expect(askerTag(undefined)).toBe("Main");
    expect(askerTag({ kind: "cli" })).toBe("Terminal");
    expect(askerTag({ kind: "subagent", id: "x", label: "Explore the header" })).toBe("Explore the header");
    expect(age(1000, 1000 + 20_000)).toBe("just now");
    expect(age(1000, 1000 + 5 * 60_000)).toBe("5 min");
  });
});

const tick = (ms = 10) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

function fakeSocket() {
  let push: (m: unknown) => void = () => {};
  const sent: { type: string; [k: string]: unknown }[] = [];
  const ws = vi.fn(function (this: Record<string, unknown>) {
    this.readyState = 1;
    this.send = (d: string) => void sent.push(JSON.parse(d));
    this.close = () => {};
    push = (m) => (this.onmessage as (e: { data: string }) => void)({ data: JSON.stringify(m) });
    setTimeout(() => (this.onopen as () => void)?.());
  });
  vi.stubGlobal("WebSocket", Object.assign(ws, { OPEN: 1 }));
  return { sent, push: (m: unknown) => act(() => push(m)) };
}

describe("Inbox in the pane (D4)", () => {
  it("shows a count with two screens, lists them with the asker, and opens the one picked; its draft survives", async () => {
    const sock = fakeSocket();
    const { container } = render(<App />);
    await tick();
    const a = card("a", Date.now() - 120_000);
    const b = card("b", Date.now(), { kind: "subagent", id: "t1", label: "Explore the header" });
    await sock.push({ ...(helloMsg([a, b]) as object), screens: [a, b] });
    const src = () => container.querySelector("iframe.screen-frame")?.getAttribute("src");
    expect(src()).toBe(a.url);
    const button = screen.getByRole("button", { name: /Inbox/ });
    expect(button.textContent).toContain("2");
    expect(button.querySelector(".kbd")?.textContent).toBe("I");
    fireEvent.click(button);
    await act(settle);
    const rows = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(rows.map((r) => r.textContent)).toEqual(["a.htmlMain2 min", "b.htmlExplore the headerjust now"]);
    sessionStorage.setItem(screenDraftKey("t1", "a.html"), JSON.stringify({ state: { choices: ["x"] }, note: "" }));
    fireEvent.click(screen.getByText("b.html"));
    expect(src()).toBe(b.url);
    // a still waits: its draft stays for when the user comes back.
    expect(sessionStorage.getItem(screenDraftKey("t1", "a.html"))).not.toBeNull();
    await sock.push({ type: "screen-closed", id: "a", status: "cancelled" });
    expect(sessionStorage.getItem(screenDraftKey("t1", "a.html"))).toBeNull();
    // One screen left: no Inbox button.
    expect(screen.queryByRole("button", { name: /Inbox/ })).toBeNull();
  });

  it("a new screen opens when the open one is untouched", async () => {
    const sock = fakeSocket();
    const { container } = render(<App />);
    await tick();
    const a = card("a", 1);
    await sock.push(helloMsg([a]));
    await sock.push({ type: "screen", screen: card("b", 2, { kind: "cli" }) });
    await tick();
    expect(container.querySelector("iframe.screen-frame")?.getAttribute("src")).toContain("/b");
  });
});

describe("inbox order with confidence (D6)", () => {
  it("low, medium, unmarked, high; ties oldest first", async () => {
    const { inboxOrder } = await import("../../../src/web/state/state");
    const c = (id: string, t: number, confidence?: ScreenCard["confidence"]) => ({ ...card(id, t), ...(confidence ? { confidence } : {}) });
    const order = inboxOrder([c("h", 1, "high"), c("u", 2), c("m", 3, "medium"), c("l2", 5, "low"), c("l1", 4, "low")]);
    expect(order.map((x) => x.id)).toEqual(["l1", "l2", "m", "u", "h"]);
  });
});
