// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../src/web/App";
import { ChatItem } from "../../../src/web/chat/ChatItem";
import { Composer } from "../../../src/web/chat/Composer";
import { initialState, reduce } from "../../../src/web/state/state";
import { BASH_FLAG, type ScreenCard } from "../../../src/shared/protocol";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const tick = (ms = 10) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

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

const card = (n: number): ScreenCard => ({ id: `s${n}`, file: `screen-${n}.html`, index: n, total: n, url: `http://127.0.0.1:1/cap/c/s${n}` });

const hello = (extra: Record<string, unknown> = {}) => ({
  type: "hello",
  context: { cwd: "/r", forkOf: null, sessionId: "11111111-2222-3333-4444-555555555555" },
  auth: "subscription",
  threadId: "t1",
  messages: [
    { id: "u1", role: "user", parts: [{ type: "text", content: "first idea" }] },
    { id: "a1", role: "assistant", parts: [{ type: "text", content: "ok" }] },
    { id: "u2", role: "user", parts: [{ type: "text", content: "second idea" }] },
  ],
  cards: [],
  openScreens: [],
  busy: false,
  handover: null,
  stopped: false,
  ...extra,
});

function Harness({ history, initial = "" }: { history: string[]; initial?: string }) {
  const [value, setValue] = useState(initial);
  return <Composer disabled={false} value={value} onChange={setValue} onSend={() => setValue("")} history={history} />;
}

const box = () => screen.getByLabelText("Message Claude") as HTMLTextAreaElement;
const key = (k: string) => fireEvent.keyDown(box(), { key: k });

describe("Arrow Up recall", () => {
  it("steps back and forward through sent messages and returns to the draft", () => {
    render(<Harness history={["one", "two"]} initial="draft" />);
    key("ArrowUp");
    expect(box().value).toBe("two");
    key("ArrowUp");
    expect(box().value).toBe("one");
    key("ArrowUp");
    expect(box().value).toBe("one");
    key("ArrowDown");
    expect(box().value).toBe("two");
    key("ArrowDown");
    expect(box().value).toBe("draft");
  });

  it("moves the caret normally below the first line", () => {
    render(<Harness history={["one"]} initial={"a\nb"} />);
    box().setSelectionRange(3, 3);
    key("ArrowUp");
    expect(box().value).toBe("a\nb");
  });

  it("typing after a recall keeps the edited text as the draft", () => {
    render(<Harness history={["one", "two"]} />);
    key("ArrowUp");
    fireEvent.change(box(), { target: { value: "two!" } });
    key("ArrowDown");
    expect(box().value).toBe("two!");
  });
});

describe("rewind and ! in the app", () => {
  it("Rewind sends the message id and puts its text back in the box", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello());
    await tick();
    const buttons = screen.getAllByRole("button", { name: "Rewind to here" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]!);
    expect(s.sent.at(-1)).toEqual({ type: "rewind", messageId: "u1" });
    expect(box().value).toBe("first idea");
  });

  it("no Rewind while Claude works; Arrow Up recalls the chat's messages", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello({ busy: true }));
    await tick();
    expect(screen.queryByRole("button", { name: "Rewind to here" })).toBeNull();
    key("ArrowUp");
    expect(box().value).toBe("second idea");
  });

  it("! runs a shell command instead of messaging Claude", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello());
    await tick();
    fireEvent.change(box(), { target: { value: "! git status" } });
    expect(document.querySelector(".compose.bash")).not.toBeNull();
    key("Enter");
    expect(s.sent.at(-1)).toEqual({ type: "bash", command: "git status" });
    expect(box().value).toBe("");
  });

  it("renders a shell result with its failure", () => {
    const m = { id: "b", role: "system", parts: [{ type: "text", content: "boom" }], metadata: { [BASH_FLAG]: { command: "x", output: "boom", exitCode: 2, timedOut: false } } };
    const { container } = render(<ChatItem message={m as never} />);
    expect(container.querySelector(".msg-bash pre")?.textContent).toBe("boom");
    expect(container.querySelector(".bash-status")?.textContent).toBe("exit code 2");
  });
});

describe("stepping back through screens", () => {
  it("the reducer keeps every screen shown", () => {
    let s = reduce(initialState, { ...hello({ screens: [card(1)] }), type: "hello" } as never);
    s = reduce(s, { type: "screen", screen: card(2) });
    s = reduce(s, { type: "screen", screen: card(2) });
    expect(s.screens.map((x) => x.id)).toEqual(["s1", "s2"]);
  });

  it("previews earlier screens read-only and keeps the current one mounted", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello({ screens: [card(1), card(2), card(3)], openScreens: [card(3)], busy: true }));
    await tick();
    expect(screen.getByText("screen 3 of 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous screen" }));
    expect(screen.getByText("screen 2 of 3")).toBeTruthy();
    expect(screen.getByTitle("screen-2.html")).toBeTruthy();
    // The waiting screen stays loaded, out of view.
    expect(screen.getByTitle("screen-3.html").closest(".pane")!.hasAttribute("hidden")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Previous screen" }));
    expect(screen.getByText("screen 1 of 3")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Previous screen" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Back to the current screen" }));
    expect(screen.queryByTitle("screen-1.html")).toBeNull();
    expect(screen.getByTitle("screen-3.html").closest(".pane")!.hasAttribute("hidden")).toBe(false);
  });

  it("Alt+Left and Alt+Right step through the screens, like Alt+[ and Alt+]", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello({ screens: [card(1), card(2), card(3)], openScreens: [card(3)], busy: true }));
    await tick();
    const alt = (key: string, code: string) => fireEvent.keyDown(document.body, { key, code, altKey: true });
    alt("ArrowLeft", "ArrowLeft");
    expect(screen.getByText("screen 2 of 3")).toBeTruthy();
    alt("[", "BracketLeft");
    expect(screen.getByText("screen 1 of 3")).toBeTruthy();
    alt("ArrowRight", "ArrowRight");
    expect(screen.getByText("screen 2 of 3")).toBeTruthy();
  });

  it("with no screen open, steps back to the last one and closes again", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello({ screens: [card(1), card(2)] }));
    await tick();
    fireEvent.click(screen.getByRole("button", { name: /Step back to the last screen/ }));
    expect(screen.getByText("screen 2 of 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByText("Screens Claude shows appear here.")).toBeTruthy();
  });
});
