// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../src/web/App";
import { formatElapsed } from "../../../src/web/chrome/ConnectingOverlay";
import { connectingState, initialState, reduce } from "../../../src/web/state/state";
import "../setup-ui-sdk";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

const hello = (over: Record<string, unknown> = {}) => ({
  type: "hello",
  context: { cwd: "/r", forkOf: null, sessionId: null },
  auth: "starting",
  threadId: "t1",
  messages: [],
  cards: [],
  openScreens: [],
  busy: false,
  handover: null,
  stopped: false,
  ...over,
});

const overlay = () => screen.queryByRole("dialog", { name: /Claude Code/ });
const body = () => document.querySelector(".body")!;

describe("connecting overlay", () => {
  it("covers the chat and pane while Claude Code starts, and lifts on subscription", async () => {
    const sock = fakeSocket();
    render(<App />);
    await tick();
    await sock.push(hello());
    expect(overlay()?.textContent).toContain("Starting Claude Code…");
    expect(overlay()?.textContent).toContain("/r · new session");
    expect(screen.getByText("Connected to vc").closest("li")?.className).toBe("done");
    expect(screen.getByText("Starting Claude Code and checking your subscription").closest("li")?.className).toBe("now");
    // The page under it takes no clicks, focus or keys: the composer is inside the inert body.
    expect(body().hasAttribute("inert")).toBe(true);
    expect(screen.getByRole("textbox", { hidden: true }).closest("[inert]")).toBe(body());
    // The header keeps only the pill and Back to CLI.
    expect(screen.queryByRole("button", { name: "☰ History" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Keyboard shortcuts" })).toBeNull();
    expect(screen.getByRole("button", { name: /Back to CLI/ })).toBeTruthy();

    await sock.push({ type: "auth", auth: "subscription" });
    expect(overlay()).toBeNull();
    expect(body().hasAttribute("inert")).toBe(false);
    expect(screen.getByRole("button", { name: "☰ History" })).toBeTruthy();
  });

  it("a failed start shows the server's reason and a Back to CLI button that asks first", async () => {
    const sock = fakeSocket();
    render(<App />);
    await tick();
    await sock.push(hello());
    await sock.push({ type: "auth", auth: "failed", error: "Claude Code would bill an API key." });
    expect(overlay()?.textContent).toContain("Claude Code didn't start");
    expect(screen.getByText("Claude Code would bill an API key.")).toBeTruthy();
    expect(screen.getByText("Fix it and run vc again, or go back to the CLI.")).toBeTruthy();
    const back = overlay()!.querySelector(".connecting-foot button")!;
    // The key hint is the button's last child (project CLAUDE.md).
    expect(back.lastElementChild?.tagName).toBe("KBD");
    fireEvent.click(back);
    expect(screen.getByRole("alertdialog", { name: "Stop here and continue in the terminal?" })).toBeTruthy();
  });

  it("a trust question in the chat lifts it, or the start could never finish", async () => {
    const sock = fakeSocket();
    render(<App />);
    await tick();
    await sock.push(hello({ cards: [{ id: "c1", kind: "trust", cwd: "/r" }] }));
    expect(overlay()).toBeNull();
    expect(body().hasAttribute("inert")).toBe(false);
    await sock.push({ type: "card-closed", id: "c1" });
    expect(overlay()).not.toBeNull();
  });

  it("only a start gets it: not a failure after a good start, a stopped or a handed-over session", () => {
    let s = reduce(initialState, hello() as never);
    expect(connectingState(s)).toBe("starting");
    s = reduce(s, { type: "auth", auth: "subscription" });
    s = reduce(s, { type: "auth", auth: "failed", error: "token rejected" });
    expect(connectingState(s)).toBeNull();
    expect(s.authError).toBe("token rejected");
    // A new session starts over.
    s = reduce(s, hello({ threadId: "t2" }) as never);
    expect(connectingState(s)).toBe("starting");
    expect(connectingState({ ...s, stopped: true })).toBeNull();
    expect(connectingState({ ...s, handover: { sessionId: "x" } as never })).toBeNull();
  });

  it("counts seconds, then minutes", () => {
    expect(formatElapsed(4_200)).toBe("4s");
    expect(formatElapsed(64_000)).toBe("1m 4s");
  });
});
