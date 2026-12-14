// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScreenCard } from "../../../src/shared/protocol";
import { App } from "../../../src/web/App";
import { previousVersion, versionOf } from "../../../src/web/panes/ComparePane";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SCREEN = "http://127.0.0.1:5001";
const card = (n: number, file: string, extra: Partial<ScreenCard> = {}): ScreenCard => ({ id: `s${n}`, file, index: n, total: n, url: `${SCREEN}/cap/c/s${n}`, ...extra });

describe("previousVersion", () => {
  it("reads versions from file names", () => {
    expect(versionOf("layout.html")).toEqual({ stem: "layout", version: 1 });
    expect(versionOf("layout-v3.html")).toEqual({ stem: "layout", version: 3 });
    expect(versionOf("nav-v2-v4.html")).toEqual({ stem: "nav-v2", version: 4 });
  });

  it("prefers `replaces`, then the closest earlier version, then the screen before", () => {
    const a = card(1, "layout.html");
    const b = card(2, "colors.html");
    const c = card(3, "layout-v2.html");
    const d = card(4, "layout-v4.html");
    const e = card(5, "other.html", { replaces: "colors.html" });
    const all = [a, b, c, d, e];
    expect(previousVersion(all, c)).toBe(a);
    expect(previousVersion(all, d)).toBe(c);
    expect(previousVersion(all, e)).toBe(b);
    expect(previousVersion(all, b)).toBe(a);
    expect(previousVersion(all, a)).toBeNull();
    // `replaces` naming a later or unknown screen falls back to the name rules.
    expect(previousVersion(all, card(3, "layout-v2.html", { replaces: "nope.html" }))).toBe(a);
  });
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
let sock: ReturnType<typeof fakeSocket>;

const tick = (ms = 10) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

async function mount(screens: ScreenCard[], waiting: ScreenCard | null) {
  sock = fakeSocket();
  const view = render(<App />);
  await tick();
  await sock.push({
    type: "hello",
    context: { cwd: "/r", forkOf: null, sessionId: null },
    auth: "subscription",
    threadId: "t1",
    messages: [],
    cards: [],
    openScreens: waiting ? [waiting] : [],
    screens,
    busy: false,
    handover: null,
    stopped: false,
  });
  return view;
}

const frames = (c: HTMLElement) => Array.from(c.querySelectorAll("iframe")).map((f) => ({ src: f.getAttribute("src"), hidden: Boolean(f.closest("[hidden]")) }));

describe("compare view", () => {
  it("no Compare button with a single screen", async () => {
    const one = card(1, "layout.html");
    await mount([one], one);
    expect(screen.queryByText("⇆ Compare")).toBeNull();
  });

  it("opens on the waiting screen and its earlier version, keeps the waiting frame loaded, and switches modes", async () => {
    const v1 = card(1, "layout.html");
    const other = card(2, "colors.html");
    const v2 = card(3, "layout-v2.html");
    const { container } = await mount([v1, other, v2], v2);
    fireEvent.click(screen.getByText("⇆ Compare"));
    const visible = frames(container).filter((f) => !f.hidden).map((f) => f.src);
    expect(visible).toEqual([v1.url, v2.url]);
    // The waiting screen's own frame is hidden, not unmounted: its picks survive.
    expect(frames(container).filter((f) => f.hidden).map((f) => f.src)).toEqual([v2.url]);
    expect(screen.getByText("Comment or draw on layout-v2.html to send Claude notes")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Swipe" }));
    const slider = screen.getByLabelText("Where the swipe line sits");
    fireEvent.change(slider, { target: { value: "30" } });
    const top = container.querySelector(".compare-after") as HTMLIFrameElement;
    expect(top.style.clipPath).toMatch(/inset\(0(px)? 0(px)? 0(px)? 30%\)/);

    fireEvent.click(screen.getByRole("radio", { name: "Onion skin" }));
    expect((container.querySelector(".compare-after") as HTMLIFrameElement).style.opacity).toBe("0.3");

    fireEvent.change(screen.getByLabelText("Before"), { target: { value: other.id } });
    expect(frames(container).filter((f) => !f.hidden).map((f) => f.src)).toEqual([other.url, v2.url]);

    fireEvent.click(screen.getByText("Back to the current screen"));
    expect(container.querySelector(".compare")).toBeNull();
    expect(frames(container).filter((f) => !f.hidden).map((f) => f.src)).toEqual([v2.url]);
  });

  it("Diff asks the server once per pair and shows the match, the grid and the image", async () => {
    const v1 = card(1, "layout.html");
    const v2 = card(2, "layout-v2.html");
    await mount([v1, v2], v2);
    fireEvent.click(screen.getByText("⇆ Compare"));
    fireEvent.click(screen.getByRole("radio", { name: "Diff" }));
    const asks = () => sent.filter((m) => m.type === "diff-screens");
    expect(asks()).toEqual([{ type: "diff-screens", before: "s1", after: "s2", width: 1280 }]);
    expect(screen.getByText("Screenshotting both screens…")).toBeTruthy();
    await sock.push({ type: "screen-diff", before: "s1", after: "s2", diff: { percent: 92.4, grid: [[100, 100, 80], [100, 100, 100], [100, 100, 100]], sizeMismatch: false, width: 1280, height: 900, image: "data:image/png;base64,AA" } });
    expect(screen.getByText("92.4% match")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("src")).toBe("data:image/png;base64,AA");
    expect(screen.getByText("80%").className).toBe("off");
    // Back to another mode and to Diff again: the result is kept, not asked for again.
    fireEvent.click(screen.getByRole("radio", { name: "Swipe" }));
    fireEvent.click(screen.getByRole("radio", { name: "Diff" }));
    expect(asks()).toHaveLength(1);
  });

  it("Diff shows why it failed", async () => {
    const v1 = card(1, "layout.html");
    const v2 = card(2, "layout-v2.html");
    await mount([v1, v2], v2);
    fireEvent.click(screen.getByText("⇆ Compare"));
    fireEvent.click(screen.getByRole("radio", { name: "Diff" }));
    await sock.push({ type: "screen-diff", before: "s1", after: "s2", error: "No Chrome or Chromium found." });
    // ui-sdk's toast region adds its own (empty, hidden) role="alert" announcer to the page.
    expect(screen.getAllByRole("alert").find((a) => !a.hasAttribute("data-ui-sdk-announcer"))?.textContent).toBe("No Chrome or Chromium found.");
  });
});


describe("compare view: notes on the newer screen", () => {
  const fromAfter = (container: HTMLElement, data: unknown) =>
    act(() => {
      const f = container.querySelector<HTMLIFrameElement>(".compare-after")!;
      window.dispatchEvent(new MessageEvent("message", { data, source: f.contentWindow, origin: SCREEN }));
    });
  const state = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ choices: [], fields: {}, ranks: {}, sliders: {}, comments: [], ...extra });

  it("Comment and Draw act on the newer screen; Send asks it for its notes and sends them with both ids", async () => {
    const v1 = card(1, "layout.html");
    const v2 = card(2, "layout-v2.html");
    const { container } = await mount([v1, v2], v2);
    fireEvent.click(screen.getByText("⇆ Compare"));
    // The hidden screen pane has its own; these are the compare view's.
    const pane = container.querySelector<HTMLElement>(".pane.compare")!;
    const comment = within(pane).getByText("✎ Comment").closest("button")!;
    expect(comment.lastElementChild?.textContent).toBe("C");
    expect(within(pane).getByText("▭ Draw").closest("button")!.lastElementChild?.textContent).toBe("D");
    const posted: unknown[] = [];
    const after = container.querySelector<HTMLIFrameElement>(".compare-after")!;
    after.contentWindow!.postMessage = ((m: unknown) => posted.push(m)) as never;
    fireEvent.click(comment);
    expect(posted.at(-1)).toEqual({ vc: "parent", type: "comment-mode", on: true });
    // A forged message from the older screen's frame is not the newer screen's.
    const beforeFrame = container.querySelector<HTMLIFrameElement>(".compare-before")!;
    await act(() => window.dispatchEvent(new MessageEvent("message", { data: { vc: "screen", type: "state", state: state({ comments: [{ selector: "#x", note: "forged" }] }), summary: "" }, source: beforeFrame.contentWindow, origin: SCREEN })));
    expect(screen.queryByText(/1 comment/)).toBeNull();
    const notes = state({ comments: [{ selector: "#title", note: "bigger" }], drawings: [{ x: 1, y: 2, w: 30, h: 20, width: 800, note: "gap", elements: [] }] });
    await fromAfter(container, { vc: "screen", type: "state", state: notes, summary: "" });
    expect(screen.getByText("1 comment · 1 drawing on layout-v2.html")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message about layout-v2.html"), { target: { value: "closer to v1" } });
    fireEvent.click(within(pane).getByText("Send to Claude"));
    expect(posted.at(-1)).toEqual({ vc: "parent", type: "collect" });
    // A second click before the frame answers sends nothing more.
    fireEvent.click(within(pane).getByText("Send to Claude"));
    expect(posted.filter((m) => (m as { type: string }).type === "collect")).toHaveLength(1);
    await fromAfter(container, { vc: "screen", type: "collected", state: notes, summary: "" });
    expect(sent.filter((m) => m.type === "compare-submit")).toEqual([
      { type: "compare-submit", before: "s1", after: "s2", message: "closer to v1", result: { choices: [], fields: {}, ranks: {}, sliders: {}, comments: notes.comments, drawings: notes.drawings } },
    ]);
    // The server took them: the newer screen loads again, clean.
    await sock.push({ type: "compare-sent", after: "s2" });
    expect(container.querySelector(".compare-after")).not.toBe(after);
    expect(screen.getByText("Comment or draw on layout-v2.html to send Claude notes")).toBeTruthy();
  });
});
