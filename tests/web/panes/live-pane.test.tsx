// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveCard, ScreenCard } from "../../../src/shared/protocol";
import { App } from "../../../src/web/App";
import { appUrl } from "../../../src/web/panes/LivePane";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sent: Record<string, unknown>[] = [];
function fakeSocket() {
  sent.length = 0;
  let push: (m: unknown) => void = () => {};
  const ws = vi.fn(function (this: Record<string, unknown>) {
    this.readyState = 1;
    this.send = (d: string) => sent.push(JSON.parse(d));
    this.close = () => {};
    push = (m) => (this.onmessage as (e: { data: string }) => void)({ data: JSON.stringify(m) });
    setTimeout(() => (this.onopen as () => void)?.());
  });
  vi.stubGlobal("WebSocket", Object.assign(ws, { OPEN: 1 }));
  return { push: (m: unknown) => act(() => push(m)) };
}
const tick = (ms = 10) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

const LIVE: LiveCard = { url: "http://127.0.0.1:7000/settings", target: "http://localhost:5173/settings", origin: "http://localhost:5173", rev: 1, by: "claude" };
const card: ScreenCard = { id: "s1", file: "layout.html", index: 1, total: 1, url: "http://127.0.0.1:5001/cap/c/s1/" };

async function mount(opts: { live?: LiveCard | null; screen?: ScreenCard | null } = {}) {
  const sock = fakeSocket();
  const view = render(<App />);
  await tick();
  await sock.push({
    type: "hello",
    context: { cwd: "/r", forkOf: null, sessionId: null },
    auth: "subscription",
    threadId: "t1",
    messages: [],
    cards: [],
    screen: opts.screen ?? null,
    screens: opts.screen ? [opts.screen] : [],
    busy: false,
    handover: null,
    stopped: false,
    live: opts.live ?? null,
  });
  return { ...view, sock };
}

describe("Live pane", () => {
  it("maps the frame's page back to the app's own URL", () => {
    expect(appUrl("http://127.0.0.1:7000/a/b?c=1#d", LIVE)).toBe("http://localhost:5173/a/b?c=1#d");
    expect(appUrl("https://elsewhere.example/", LIVE)).toBe("https://elsewhere.example/");
  });

  it("opens from the empty pane, sends the typed URL, and frames the app at the live port", async () => {
    const { container, sock } = await mount();
    fireEvent.click(screen.getByText("● Open your app live"));
    const input = screen.getByLabelText("App URL on this machine");
    fireEvent.change(input, { target: { value: " http://localhost:5173/settings " } });
    fireEvent.submit(input.closest("form")!);
    expect(sent.filter((m) => m.type === "open-live")).toEqual([{ type: "open-live", url: "http://localhost:5173/settings" }]);
    await sock.push({ type: "live", live: { ...LIVE, by: "user" } });
    const frame = container.querySelector("iframe.live-frame")!;
    expect(frame.getAttribute("src")).toBe(LIVE.url);
    expect(frame.hasAttribute("sandbox")).toBe(false);
    fireEvent.click(screen.getByText("✕ Close app"));
    expect(sent.at(-1)).toEqual({ type: "close-live" });
  });

  it("comes up when Claude opens an app, and a new screen takes the pane back", async () => {
    const { container, sock } = await mount({ screen: card });
    expect(container.querySelector(".pane.live")).toBeNull();
    await sock.push({ type: "live", live: LIVE });
    expect(container.querySelector(".pane.live")).not.toBeNull();
    // The waiting screen stays mounted (hidden) underneath, so its picks survive.
    expect(container.querySelector(`iframe[src="${card.url}"]`)!.closest("[hidden]")).not.toBeNull();
    fireEvent.click(screen.getByText("Back to the current screen"));
    expect(container.querySelector(".pane.live")).toBeNull();
    await sock.push({ type: "live", live: { ...LIVE, rev: 2 } });
    expect(container.querySelector(".pane.live")).not.toBeNull();
    await sock.push({ type: "screen", screen: { ...card, id: "s2", file: "next.html", index: 2, total: 2 } });
    expect(container.querySelector(".pane.live")).toBeNull();
  });

  it("the screen's ● Live button carries its key, and L toggles the pane", async () => {
    const { container } = await mount({ screen: card });
    const button = screen.getByText("● Live").closest("button")!;
    expect(button.lastElementChild?.className).toBe("kbd");
    expect(button.lastElementChild?.textContent).toBe("L");
    fireEvent.keyDown(document.body, { key: "l", code: "KeyL" });
    await tick();
    expect(container.querySelector(".pane.live")).not.toBeNull();
    fireEvent.keyDown(document.body, { key: "l", code: "KeyL" });
    await tick();
    expect(container.querySelector(".pane.live")).toBeNull();
  });
});
