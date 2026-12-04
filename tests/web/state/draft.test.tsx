// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../src/web/App";
import { screenDraftKey } from "../../../src/web/state/screen-draft";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => sessionStorage.clear());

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

const hello = (threadId: string) => ({
  type: "hello",
  context: { cwd: "/r", forkOf: null, sessionId: null },
  auth: "subscription",
  threadId,
  messages: [],
  cards: [],
  openScreens: [],
  busy: false,
  handover: null,
  stopped: false,
});

const box = () => screen.getByLabelText("Message Claude") as HTMLTextAreaElement;

async function mount(threadId: string) {
  const sock = fakeSocket();
  render(<App />);
  await tick();
  await sock.push(hello(threadId));
  return sock;
}

describe("composer draft", () => {
  it("survives a reload of the same session", async () => {
    await mount("t1");
    fireEvent.change(box(), { target: { value: "half a thought" } });
    cleanup();
    await mount("t1");
    expect(box().value).toBe("half a thought");
  });

  it("is kept per session: switching shows the other session's draft", async () => {
    const sock = await mount("t1");
    fireEvent.change(box(), { target: { value: "for t1" } });
    await sock.push(hello("t2"));
    expect(box().value).toBe("");
    await sock.push(hello("t1"));
    expect(box().value).toBe("for t1");
  });
});

describe("screen picks draft", () => {
  it("is dropped once the screen stops waiting, and kept across a reconnect hello", async () => {
    const screenCard = { id: "s1", file: "layout.html", index: 1, total: 1, url: "http://127.0.0.1:5001/cap/c/s1" };
    const key = screenDraftKey("t1", "layout.html");
    const sock = fakeSocket();
    render(<App />);
    await tick();
    await sock.push({ ...hello("t1"), openScreens: [screenCard], screens: [screenCard] });
    sessionStorage.setItem(key, JSON.stringify({ state: { choices: ["b"] }, note: "" }));
    await sock.push({ ...hello("t1"), openScreens: [screenCard], screens: [screenCard] });
    expect(sessionStorage.getItem(key)).not.toBeNull();
    await sock.push({ type: "screen-closed", id: "s1", status: "sent" });
    expect(sessionStorage.getItem(key)).toBeNull();
  });
});

