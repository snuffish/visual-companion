// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { settle } from "@ui-sdk/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../setup-ui-sdk";
import { App } from "../../../src/web/App";
import { lastUserImages } from "../../../src/web/state/chat-connection";
import { ChatItem } from "../../../src/web/chat/ChatItem";
import { appendQuote, quoteBlock } from "../../../src/web/chat/Quote";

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

const hello = {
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
};

describe("Markdown replies", () => {
  it("renders Markdown and keeps raw HTML escaped", () => {
    const message = { id: "a", role: "assistant", parts: [{ type: "text", content: "**bold** and `code`\n\n- one\n- two\n\n<img src=x onerror=alert(1)>" }] };
    const { container } = render(<ChatItem message={message as never} />);
    expect(container.querySelector(".msg-ai strong")?.textContent).toBe("bold");
    expect(container.querySelector(".msg-ai code")?.textContent).toBe("code");
    expect(container.querySelectorAll(".msg-ai li")).toHaveLength(2);
    expect(container.querySelector(".msg-ai img")).toBeNull();
  });
});

describe("usage meter", () => {
  it("shows context and the fullest plan limit, with details on click", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello);
    await s.push({
      type: "usage",
      usage: {
        model: "claude-opus-5-5",
        context: { tokens: 46_000, max: 200_000, percent: 23 },
        costUsd: 0.42,
        tokens: { input: 1200, output: 800, cacheRead: 40_000, cacheWrite: 5000 },
        turns: 3,
        lastTurnMs: 8400,
        rateLimits: [
          { window: "seven_day", utilization: 12, resetsAt: null, status: "allowed" },
          { window: "five_hour", utilization: 41, resetsAt: null, status: "allowed" },
        ],
      },
    });
    await tick();
    const button = screen.getByRole("button", { name: "Usage and context" });
    expect(button.textContent).toContain("Context 23%");
    expect(button.textContent).toContain("5h 41%");
    expect(button.textContent).toContain("≈$0.42");
    fireEvent.click(button);
    await act(settle);
    const pop = screen.getByRole("dialog", { name: "Usage details" });
    expect(pop.textContent).toContain("46k / 200k tokens");
    expect(pop.textContent).toContain("Weekly limit");
    expect(pop.textContent).toContain("last took 8.4s");
  });
});

describe("quotes", () => {
  it("quotes each line and starts on its own paragraph", () => {
    expect(quoteBlock("a\nb")).toBe("> a\n> b\n\n");
    expect(quoteBlock("x", "a.html")).toBe("> From a.html:\n> x\n\n");
    expect(appendQuote("", "> q\n\n")).toBe("> q\n\n");
    expect(appendQuote("hi\n", "> q\n\n")).toBe("hi\n\n> q\n\n");
  });
});

describe("pasted images", () => {
  it("a pasted image shows as a thumbnail and goes out with the message", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push(hello);
    await tick();
    const box = screen.getByLabelText("Message Claude");
    const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    fireEvent.paste(box, { clipboardData: { files: [file], getData: () => "" } });
    await tick(50);
    expect(screen.getByAltText("Pasted image 1")).toBeTruthy();

    fireEvent.change(box, { target: { value: "what is this" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await tick();
    const sent = s.sent.find((m) => m.type === "send")!;
    expect(sent.text).toBe("what is this");
    expect(sent.images).toEqual([{ mimeType: "image/png", data: "iVBORw==" }]);
    expect(screen.queryByAltText("Pasted image 1")).toBeNull();
  });

  it("Enter while a screen waits sends the pasted image with the screen and clears it", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push({ ...hello, openScreens: [{ id: "s1", file: "a.html", url: "/cap/c/s1", index: 1, total: 1 }] });
    await tick();
    const box = screen.getByLabelText("Message Claude");
    const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    fireEvent.paste(box, { clipboardData: { files: [file], getData: () => "" } });
    await tick(50);
    fireEvent.change(box, { target: { value: "like this" } });
    fireEvent.keyDown(box, { key: "Enter" });
    // No frame answers the collect in jsdom, so the pane falls back after its 1.5 s wait.
    await vi.waitFor(() => expect(s.sent.find((m) => m.type === "screen-submit")).toBeTruthy(), { timeout: 3000 });
    expect(s.sent.find((m) => m.type === "screen-submit")).toMatchObject({ id: "s1", result: { message: "like this" }, images: [{ mimeType: "image/png", data: "iVBORw==" }] });
    expect(screen.queryByAltText("Pasted image 1")).toBeNull();
  });

  it("a second Send while the screen's picks are on their way sends nothing more", async () => {
    const s = fakeSocket();
    render(<App />);
    await tick();
    await s.push({ ...hello, openScreens: [{ id: "s1", file: "a.html", url: "/cap/c/s1", index: 1, total: 1 }] });
    await tick();
    const box = screen.getByLabelText("Message Claude");
    fireEvent.change(box, { target: { value: "like this" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.keyDown(box, { key: "Enter" });
    await vi.waitFor(() => expect(s.sent.find((m) => m.type === "screen-submit")).toBeTruthy(), { timeout: 3000 });
    await tick(50);
    expect(s.sent.filter((m) => m.type === "screen-submit")).toHaveLength(1);
  });

  it("lastUserImages reads the data images of the last user message", () => {
    const msgs = [{ id: "u", role: "user", parts: [{ type: "image", source: { type: "data", value: "AA==", mimeType: "image/gif" } }, { type: "text", content: "x" }] }];
    expect(lastUserImages(msgs)).toEqual([{ mimeType: "image/gif", data: "AA==" }]);
  });
});
