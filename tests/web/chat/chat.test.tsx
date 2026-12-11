// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../src/web/App";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 10)));

/** A fake socket: `push` delivers a server message, `sent` holds what the page posted. */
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

const hello = (messages: unknown[] = []) => ({
  type: "hello",
  context: { cwd: "/r", forkOf: null, sessionId: null },
  auth: "subscription",
  threadId: "t1",
  messages,
  cards: [],
  openScreens: [],
  busy: false,
  handover: null,
  stopped: false,
});
const agui = (chunk: Record<string, unknown>) => ({ type: "agui", chunk: { timestamp: 1, ...chunk } });

describe("chat over useChat and AG-UI", () => {
  it("shows the transcript from hello, including notices", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(
      hello([
        { id: "u1", role: "user", parts: [{ type: "text", content: "hi there" }] },
        { id: "a1", role: "assistant", parts: [{ type: "text", content: "hello back" }] },
        { id: "n1", role: "system", parts: [{ type: "text", content: "Stopped." }], metadata: { vcNotice: true } },
      ]),
    );
    await tick();
    expect(screen.getByText("hi there").className).toBe("msg-user");
    expect(screen.getByText("hello back").closest(".msg-ai")).toBeTruthy();
    expect(screen.getByText("Stopped.").className).toBe("msg-notice");
  });

  it("draws one who line per turn: You on the user's message, Claude on the reply's first text part only", async () => {
    const s = fakeSocket();
    const { container } = render(<App />);
    await tick();
    await s.push(
      hello([
        { id: "u1", role: "user", parts: [{ type: "text", content: "hi there" }] },
        {
          id: "a1",
          role: "assistant",
          parts: [
            { type: "text", content: "first part" },
            { type: "tool-call", id: "c1", name: "Read", arguments: "{}", state: "input-complete" },
            { type: "text", content: "second part" },
          ],
        },
      ]),
    );
    await tick();
    const who = [...container.querySelectorAll("[data-who]")].map((el) => el.getAttribute("data-who"));
    expect(who).toEqual(["You", "Claude"]);
    expect(screen.getByText("first part").closest(".msg-ai")?.getAttribute("data-who")).toBe("Claude");
    expect(screen.getByText("second part").closest(".msg-ai")?.hasAttribute("data-who")).toBe(false);
    // The who line is CSS: no "You" or "Claude" text enters the transcript.
    expect(screen.queryByText(/^(You|Claude)$/)).toBeNull();
    expect(screen.getByText("first part").textContent).toBe("first part");
  });

  it("streams text token by token and shows tool lines, hiding AskUserQuestion", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello());
    await tick();
    await s.push(agui({ type: "RUN_STARTED", runId: "r1", threadId: "t1" }));
    await s.push(agui({ type: "TEXT_MESSAGE_START", messageId: "m1", role: "assistant" }));
    await s.push(agui({ type: "TEXT_MESSAGE_CONTENT", messageId: "m1", delta: "Hel" }));
    await tick();
    expect(screen.getByText("Hel").closest(".msg-ai")).toBeTruthy();
    await s.push(agui({ type: "TEXT_MESSAGE_CONTENT", messageId: "m1", delta: "lo" }));
    await s.push(agui({ type: "TEXT_MESSAGE_END", messageId: "m1" }));
    for (const [id, name, input] of [
      ["t1", "Bash", { command: "ls -la" }],
      ["t2", "AskUserQuestion", { questions: [] }],
      ["t3", "mcp__vc__show_screen", { file: "a.html" }],
    ] as const) {
      await s.push(agui({ type: "TOOL_CALL_START", toolCallId: id, toolCallName: name }));
      await s.push(agui({ type: "TOOL_CALL_END", toolCallId: id, toolCallName: name, input }));
    }
    await s.push(agui({ type: "RUN_FINISHED", runId: "r1", threadId: "t1", finishReason: "stop" }));
    await tick();
    expect(screen.getByText("Hello").closest(".msg-ai")).toBeTruthy();
    expect(screen.getByText("▸ Bash · ls -la").className).toBe("msg-tool");
    expect(screen.getByText("▸ show_screen · a.html · waiting for Send")).toBeTruthy();
    expect(screen.queryByText(/AskUserQuestion/)).toBeNull();
  });

  it("folds a run of three or more tool calls into one group; shorter runs stay as lines", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool-call", id, name, arguments: JSON.stringify(input), input, state: "input-complete" });
    const result = (id: string, state = "complete") => ({ type: "tool-result", toolCallId: id, content: "", state });
    await s.push(
      hello([
        {
          id: "a1",
          role: "assistant",
          parts: [
            call("c1", "Read", { file_path: "/a.ts" }),
            result("c1"),
            call("c2", "Read", { file_path: "/b.ts" }),
            { type: "thinking", content: "" },
            call("c3", "Bash", { command: "git status" }),
            result("c3", "error"),
            { type: "text", content: "Found it." },
            call("c4", "Bash", { command: "ls" }),
            call("c5", "Bash", { command: "pwd" }),
          ],
        },
      ]),
    );
    await tick();
    const groups = document.querySelectorAll("details.msg-tools");
    expect(groups).toHaveLength(1);
    expect(groups[0]!.querySelector("summary")!.textContent).toBe("3 tool calls · Read 2, Bash · 1 failed");
    expect(groups[0]!.getAttribute("data-status")).toBe("error");
    expect(groups[0]!.querySelectorAll(".msg-tool")).toHaveLength(3);
    expect(screen.getByText("▸ Bash · ls").closest("details")).toBeNull();
    expect(screen.getByText("▸ Bash · pwd").closest("details")).toBeNull();
  });

  it("a snapshot from the server replaces the optimistic user bubble: one bubble, no duplicate", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello());
    await tick();
    const box = screen.getByLabelText("Message Claude") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "build it" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await tick();
    const send = s.sent.find((m) => m.type === "send")!;
    expect(send).toMatchObject({ type: "send", text: "build it" });
    expect(typeof send.runId).toBe("string");
    await s.push(agui({ type: "MESSAGES_SNAPSHOT", messages: [{ id: "server-u1", role: "user", parts: [{ type: "text", content: "build it" }] }] }));
    await s.push(agui({ type: "RUN_STARTED", runId: send.runId, threadId: "t1" }));
    await s.push(agui({ type: "RUN_FINISHED", runId: send.runId, threadId: "t1", finishReason: "stop" }));
    await tick();
    expect(screen.getAllByText("build it")).toHaveLength(1);
  });

  it("Ctrl+Enter adds a new line at the caret and sends nothing", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello());
    await tick();
    const box = screen.getByLabelText("Message Claude") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "ab" } });
    box.setSelectionRange(1, 1);
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await tick();
    expect(box.value).toBe("a\nb");
    expect(s.sent.find((m) => m.type === "send")).toBeUndefined();
  });
});
