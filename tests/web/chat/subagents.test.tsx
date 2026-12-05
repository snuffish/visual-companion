// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../setup-ui-sdk";
import { App } from "../../../src/web/App";
import type { SubagentInfo } from "../../../src/shared/protocol";
import { initialState, reduce } from "../../../src/web/state/state";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 10)));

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

const hello = (over: Record<string, unknown> = {}) => ({
  type: "hello",
  context: { cwd: "/r", forkOf: null, sessionId: null },
  auth: "subscription",
  threadId: "t1",
  messages: [],
  cards: [],
  openScreens: [],
  busy: true,
  handover: null,
  stopped: false,
  ...over,
});
const agui = (chunk: Record<string, unknown>) => ({ type: "agui", chunk: { timestamp: 1, ...chunk } });

const agent = (over: Partial<SubagentInfo> = {}): SubagentInfo => ({
  id: "task1",
  toolUseId: "call1",
  parentId: null,
  description: "Find auth code",
  agentType: "Explore",
  prompt: "Look for the login flow",
  status: "running",
  background: false,
  startedAt: Date.now() - 5000,
  endedAt: null,
  tokens: 1500,
  toolUses: 1,
  summary: null,
  result: null,
  steps: [
    { kind: "text", text: "Searching the repo" },
    { kind: "tool", id: "r1", name: "Grep", detail: "login", status: "running" },
  ],
  droppedSteps: 0,
  ...over,
});

describe("subagents state", () => {
  it("hello sets the list; a subagent message replaces its entry or adds a new one", () => {
    let s = reduce(initialState, hello({ subagents: [agent()] }) as never);
    expect(s.subagents).toHaveLength(1);
    s = reduce(s, { type: "subagent", subagent: agent({ status: "completed" }) });
    expect(s.subagents.map((x) => x.status)).toEqual(["completed"]);
    s = reduce(s, { type: "subagent", subagent: agent({ id: "task2" }) });
    expect(s.subagents.map((x) => x.id)).toEqual(["task1", "task2"]);
  });
});

describe("subagent indicator and viewer", () => {
  it("the bar shows running subagents and opens the viewer; Escape closes it", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello({ subagents: [agent()] }));
    await tick();
    const bar = screen.getByRole("button", { name: /1 agent running/ });
    expect(bar.textContent).toContain("Explore · Find auth code");
    expect(bar.textContent).toContain("Grep · login");

    fireEvent.click(bar);
    const dialog = screen.getByRole("dialog", { name: "Subagents" });
    expect(within(dialog).getByText("Searching the repo")).toBeTruthy();
    expect(within(dialog).getByText("▸ Grep · login").dataset.status).toBe("running");

    fireEvent.keyDown(dialog, { key: "Escape" });
    await tick();
    expect(screen.queryByRole("dialog", { name: "Subagents" })).toBeNull();

    await s.push({ type: "subagent", subagent: agent({ status: "completed", endedAt: Date.now(), result: "Auth is in src/auth.ts" }) });
    await tick();
    expect(screen.queryByRole("button", { name: /agent running/ })).toBeNull();
  });

  it("the Agent tool line names the subagent and opens the viewer on it, with its result", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello({ subagents: [agent({ status: "completed", endedAt: Date.now(), result: "Auth is in src/auth.ts" })] }));
    await tick();
    await s.push(agui({ type: "RUN_STARTED", runId: "r1", threadId: "t1" }));
    await s.push(agui({ type: "TOOL_CALL_START", toolCallId: "call1", toolCallName: "Agent" }));
    await s.push(agui({ type: "TOOL_CALL_END", toolCallId: "call1", toolCallName: "Agent", input: { description: "Find auth code", subagent_type: "Explore", prompt: "..." } }));
    await tick();
    const line = screen.getByRole("button", { name: /▸ Agent · Explore · Find auth code/ });
    fireEvent.click(line);
    const dialog = screen.getByRole("dialog", { name: "Subagents" });
    expect(within(dialog).getByText("Auth is in src/auth.ts")).toBeTruthy();
    expect(within(dialog).getAllByText(/^Done/)).toHaveLength(2);
  });

  it("Stop in the bar and the viewer stops that subagent; pinned steps go with a note, and clear once it reached Claude", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello({ subagents: [agent({ droppedSteps: 2 })] }));
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Stop Explore · Find auth code" }));
    expect(s.sent.filter((m) => m.type === "stop-subagent")).toEqual([{ type: "stop-subagent", id: "task1" }]);

    fireEvent.click(screen.getByRole("button", { name: /1 agent running/ }));
    const dialog = screen.getByRole("dialog", { name: "Subagents" });
    fireEvent.click(within(dialog).getByRole("button", { name: "■ Stop" }));
    expect(s.sent.filter((m) => m.type === "stop-subagent")).toHaveLength(2);

    const pins = within(dialog).getAllByTitle(/^Pin:/);
    fireEvent.click(pins[1]!);
    expect(within(dialog).getByText("1 pinned step go with it")).toBeTruthy();
    const box = within(dialog).getByLabelText("Note to Claude about this subagent");
    fireEvent.change(box, { target: { value: "skip the tests folder" } });
    const send = within(dialog).getByRole("button", { name: /Send to Claude/ });
    expect(send.lastElementChild?.className).toBe("kbd");
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    expect(s.sent.filter((m) => m.type === "subagent-note")).toEqual([{ type: "subagent-note", id: "task1", text: "skip the tests folder", pins: [3] }]);
    await s.push({ type: "subagent-note-sent", id: "task1" });
    expect(within(dialog).getByText("Pin steps above to quote them")).toBeTruthy();
  });
});
