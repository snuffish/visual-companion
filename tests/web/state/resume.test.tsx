// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../src/web/App";
import { contextLine, initialState, reduce } from "../../../src/web/state/state";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const tick = (ms = 10) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

function fakeSocket() {
  const sent: { type: string }[] = [];
  let push: (m: unknown) => void = () => {};
  const ws = vi.fn(function (this: Record<string, unknown>) {
    this.readyState = 1;
    this.send = (s: string) => sent.push(JSON.parse(s));
    this.close = () => {};
    push = (m) => (this.onmessage as (e: { data: string }) => void)({ data: JSON.stringify(m) });
    setTimeout(() => (this.onopen as () => void)?.());
  });
  vi.stubGlobal("WebSocket", Object.assign(ws, { OPEN: 1 }));
  return { sent, push: (m: unknown) => act(() => push(m)) };
}

const hello = (over: Record<string, unknown>) => ({
  type: "hello",
  context: { cwd: "/r", forkOf: null, sessionId: "11111111-2222-3333-4444-555555555555" },
  auth: "subscription",
  threadId: "t1",
  messages: [],
  cards: [],
  openScreens: [],
  busy: false,
  handover: null,
  stopped: false,
  ...over,
});

describe("resume after Claude Code stopped", () => {
  it("the stopped pane offers Resume session and New session when the session is resumable", async () => {
    const sock = fakeSocket();
    render(<App />);
    await tick();
    await sock.push(hello({}));
    expect(screen.queryByRole("button", { name: "Resume session" })).toBeNull();
    await sock.push({ type: "server-stopped", resumable: true });
    fireEvent.click(screen.getByRole("button", { name: "Resume session" }));
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(sock.sent.map((m) => m.type)).toEqual(["resume-session", "new-session"]);
  });

  it("no Resume when vc itself stopped", async () => {
    const sock = fakeSocket();
    render(<App />);
    await tick();
    await sock.push(hello({ stopped: true, resumable: false }));
    expect(screen.getByText("This session has stopped.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resume session" })).toBeNull();
  });

  it("the reducer takes resumable from hello and server-stopped; the header names a session resumed in place", () => {
    let s = reduce(initialState, hello({ stopped: true, resumable: true }) as never);
    expect(s.resumable).toBe(true);
    s = reduce(s, hello({}) as never);
    expect(s.resumable).toBe(false);
    s = reduce(s, { type: "server-stopped", resumable: true });
    expect(s).toMatchObject({ stopped: true, resumable: true });
    expect(contextLine({ cwd: "/r", forkOf: null, sessionId: "11111111-2222", resumed: true }, null)).toBe("/r · session 11111111");
  });
});
