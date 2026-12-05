// @vitest-environment jsdom
import type { UIMessage } from "@tanstack/ai";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../src/web/App";
import { AppHotkeysRoot } from "../../../src/web/chrome/Hotkeys";
import { phaseOf, toolResults, toolStatus, Working } from "../../../src/web/chat/Progress";
import { initialState, reduce } from "../../../src/web/state/state";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 10)));

function fakeSocket() {
  const sent: Record<string, unknown>[] = [];
  let push: (m: unknown) => void = () => {};
  const ws = vi.fn(function (this: Record<string, unknown>) {
    this.readyState = 1;
    this.send = (d: string) => sent.push(JSON.parse(d));
    this.close = () => {};
    push = (m) => (this.onmessage as (e: { data: string }) => void)({ data: JSON.stringify(m) });
    setTimeout(() => (this.onopen as () => void)?.());
  });
  vi.stubGlobal("WebSocket", Object.assign(ws, { OPEN: 1 }));
  return { sent, push: (m: unknown) => act(() => push(m)) };
}

const hello = (over: Record<string, unknown> = {}) => ({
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
  ...over,
});
const agui = (chunk: Record<string, unknown>) => ({ type: "agui", chunk: { timestamp: 1, ...chunk } });
const assistant = (...parts: unknown[]) => [{ id: "a", role: "assistant", parts }] as unknown as UIMessage[];
const call = { type: "tool-call", id: "c1", name: "Bash", arguments: "{}", state: "input-complete" } as const;

describe("progress phase and tool status", () => {
  it("names what Claude is doing from the newest part", () => {
    const none = new Map<string, "done" | "error">();
    expect(phaseOf([], none, 0)).toBe("Starting");
    expect(phaseOf(assistant({ type: "thinking", content: "" }), none, 0)).toBe("Thinking");
    expect(phaseOf(assistant(call), none, 0)).toBe("Running Bash");
    expect(phaseOf(assistant(call), new Map([["c1", "done"]]), 0)).toBe("Thinking");
    expect(phaseOf(assistant({ type: "text", content: "hi" }), none, 100)).toBe("Writing");
    expect(phaseOf(assistant({ type: "text", content: "hi" }), none, 5000)).toBe("Finishing up");
  });

  it("a tool call is running until its result arrives, and idle once the turn ended without one", () => {
    const results = toolResults(assistant(call, { type: "tool-result", toolCallId: "c1", content: "x", state: "error" }));
    expect(toolStatus(call, results, true)).toBe("error");
    expect(toolStatus(call, new Map(), true)).toBe("running");
    expect(toolStatus(call, new Map(), false)).toBe("idle");
  });
});

describe("status row and Stop", () => {
  it("shows the phase while busy; Stop and Esc send interrupt", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello({ busy: true }));
    await tick();
    await s.push(agui({ type: "RUN_STARTED", runId: "r1", threadId: "t1" }));
    await s.push(agui({ type: "TOOL_CALL_START", toolCallId: "t1", toolCallName: "Bash" }));
    await s.push(agui({ type: "TOOL_CALL_END", toolCallId: "t1", toolCallName: "Bash", input: { command: "ls" } }));
    await tick();
    expect(screen.getAllByRole("status").map((s) => s.textContent).join("\n")).toContain("Running Bash…");
    expect(screen.getByText("▸ Bash · ls").dataset.status).toBe("running");

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    fireEvent.keyDown(screen.getByLabelText("Message Claude"), { key: "Escape" });
    expect(s.sent.filter((m) => m.type === "interrupt")).toHaveLength(2);

    await s.push({ type: "busy", busy: false });
    await tick();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });
});

describe("status row elapsed time", () => {
  it("keeps the ticking elapsed time out of the status live region", () => {
    render(
      <AppHotkeysRoot>
        <Working messages={[]} results={new Map()} since={Date.now() - 65_000} onStop={() => {}} />
      </AppHotkeysRoot>,
    );
    // An earlier test's App leaves ui-sdk's page-wide announcer (also role="status") in the body.
    const status = screen.getAllByRole("status").find((s) => !s.hasAttribute("data-ui-sdk-announcer"));
    expect(status?.textContent).toBe("Starting…");
    expect(screen.getByText(/^1m 0\ds$/).closest('[role="status"]')).toBeNull();
  });
});

describe("sent screen", () => {
  const card = { id: "s1", file: "a.html", url: "/cap/c/s1", index: 1, total: 1 };

  it("stays as sentScreen after Send, and clears when the next screen comes or it was cancelled", () => {
    let s = reduce(initialState, { type: "screen", screen: card } as never);
    s = reduce(s, { type: "screen-closed", id: "s1", status: "sent" });
    expect(s.screen).toBeNull();
    expect(s.sentScreen?.id).toBe("s1");
    expect(reduce(s, { type: "screen", screen: { ...card, id: "s2" } } as never).sentScreen).toBeNull();
    const cancelled = reduce(reduce(initialState, { type: "screen", screen: card } as never), { type: "screen-closed", id: "s1", status: "cancelled" });
    expect(cancelled.sentScreen).toBeNull();
  });

  it("sends the footer's note as the screen's message, before any composer text", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello({ openScreens: [card] }));
    await tick();
    fireEvent.change(screen.getByLabelText("Message for the whole screen"), { target: { value: "  bigger gaps  " } });
    fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "and warmer colours" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to Claude" }));
    // No frame answers the collect in jsdom, so the pane falls back after its 1.5 s wait.
    await vi.waitFor(() => expect(s.sent.find((m) => m.type === "screen-submit")).toBeTruthy(), { timeout: 3000 });
    expect(s.sent.find((m) => m.type === "screen-submit")).toMatchObject({ id: "s1", result: { message: "bigger gaps\n\nand warmer colours" } });
  });

  it("keeps the same frame in view, dimmed, with no Send button", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello({ openScreens: [card] }));
    await tick();
    const frame = screen.getByTitle("a.html");
    await s.push({ type: "screen-closed", id: "s1", status: "sent" });
    await s.push({ type: "busy", busy: true });
    await tick();
    expect(screen.getByTitle("a.html")).toBe(frame);
    expect(frame.closest(".pane")?.className).toBe("pane sent");
    expect(screen.queryByRole("button", { name: "Send to Claude" })).toBeNull();
    expect(screen.getByText("Sent · Claude is working…")).toBeTruthy();
  });
});
