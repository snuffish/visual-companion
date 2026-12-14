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
    openScreens: opts.screen ? [opts.screen] : [],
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

describe("Live pane: the notes queue and Send", () => {
  const EL = { selector: "body > h1", text: "Welcome back", html: "<h1>Welcome back</h1>", styles: {}, source: { file: "src/pages/Home.tsx", line: 3, via: "data-source" } };
  const fromFrame = (container: HTMLElement, data: unknown, origin = "http://127.0.0.1:7000") =>
    act(() => {
      const frame = container.querySelector<HTMLIFrameElement>("iframe.live-frame")!;
      window.dispatchEvent(new MessageEvent("message", { data, origin, source: frame.contentWindow }));
    });

  it("keeps the notes of earlier page loads, drops forged ones, and sends them all with the note", async () => {
    const { container, sock } = await mount({ live: LIVE });
    fireEvent.click(screen.getByText("● Open your app live"));
    await fromFrame(container, { vc: "live", type: "annotations", load: "a", items: [{ kind: "comment", id: "comment-1", url: "http://127.0.0.1:7000/", note: "friendlier", element: EL }] });
    // The page navigated: a new load with its own notes; the first load's stay queued.
    await fromFrame(container, { vc: "live", type: "annotations", load: "b", items: [{ kind: "pick", id: "pick-1", url: "http://127.0.0.1:7000/settings", note: "", element: { ...EL, text: "Save", source: undefined } }] });
    // Not from the live origin, or not the protocol: dropped.
    await fromFrame(container, { vc: "live", type: "annotations", load: "c", items: [{ kind: "pick", id: "pick-9", url: "/", note: "", element: EL }] }, "https://evil.example");
    await fromFrame(container, { vc: "live", type: "annotations", load: "d", items: [{ kind: "pick", id: "pick-9", url: "/", note: "", element: { ...EL, html: 7 } }] });
    const rows = () => Array.from(container.querySelectorAll(".live-queue li")).map((li) => li.textContent);
    expect(rows()).toEqual(["✎1“Welcome back”: friendlierHome.tsx×", "⌖2“Save”×Looking for the decision behind it…"]);
    // × on an earlier load's note is the pane's own; on the current load it asks the frame.
    fireEvent.click(screen.getByLabelText("Remove note 1"));
    expect(rows()).toEqual(["⌖1“Save”×Looking for the decision behind it…"]);
    fireEvent.change(screen.getByLabelText("Message about the app"), { target: { value: "Tidy it" } });
    fireEvent.click(screen.getByText("Send to Claude"));
    expect(sent.filter((m) => m.type === "live-submit")).toEqual([
      { type: "live-submit", message: "Tidy it", annotations: [{ kind: "pick", id: "pick-1", url: "http://127.0.0.1:7000/settings", note: "", element: { ...EL, text: "Save", source: undefined } }] },
    ]);
    // Kept until the server says it took them.
    expect(rows()).toHaveLength(1);
    await sock.push({ type: "live-sent", count: 1 });
    expect(rows()).toHaveLength(0);
    expect((screen.getByLabelText("Message about the app") as HTMLInputElement).value).toBe("");
  });

  it("past 50 notes Send waits and says how many to remove, instead of dropping the rest", async () => {
    const { container, sock } = await mount({ live: LIVE });
    fireEvent.click(screen.getByText("● Open your app live"));
    const picks = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ kind: "pick", id: `pick-${from + i}`, url: "http://127.0.0.1:7000/", note: "", element: { ...EL, source: undefined } }));
    // 30 on the first page, 30 on the next: 60 in the queue.
    await fromFrame(container, { vc: "live", type: "annotations", load: "a", items: picks(30) });
    await fromFrame(container, { vc: "live", type: "annotations", load: "b", items: picks(30) });
    const button = () => screen.getByText("Send to Claude").closest("button") as HTMLButtonElement;
    expect(container.querySelectorAll(".live-queue li")).toHaveLength(60);
    expect(button().disabled).toBe(true);
    expect(container.querySelector(".live-over")?.textContent).toBe("✗ 60 notes: Send takes 50 at a time. Remove 10 to send.");
    fireEvent.click(button());
    expect(sent.filter((m) => m.type === "live-submit")).toEqual([]);
    // The page drops 10 of its own: 50 left, all of them sent, none lost.
    await fromFrame(container, { vc: "live", type: "annotations", load: "b", items: picks(20) });
    expect(container.querySelector(".live-over")).toBeNull();
    fireEvent.click(button());
    const submits = sent.filter((m): m is { type: string; annotations: unknown[] } => m.type === "live-submit");
    expect(submits).toHaveLength(1);
    expect(submits[0]!.annotations).toHaveLength(50);
    await sock.push({ type: "live-sent", count: 50 });
    expect(container.querySelectorAll(".live-queue li")).toHaveLength(0);
  });

  it("mode buttons carry their keys, and the frame's mode shows in the pane", async () => {
    const { container } = await mount({ live: LIVE });
    fireEvent.click(screen.getByText("● Open your app live"));
    for (const [label, key] of [["✎ Comment", "C"], ["▭ Draw", "D"], ["⌖ Pick", "P"]]) {
      const b = screen.getByText(label).closest("button")!;
      expect(b.lastElementChild?.textContent).toBe(key);
    }
    await fromFrame(container, { vc: "live", type: "mode", mode: "draw", tool: "pen" });
    // The key goes in the chip, not the label text (CLAUDE.md).
    const on = screen.getByText("▭ Drawing").closest("button")!;
    expect(on.lastElementChild?.className).toBe("kbd");
    expect(on.textContent).not.toMatch(/Esc/);
    expect(screen.getByRole("radio", { name: /Pen/ }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByText("Send to Claude").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("D7: a pick matched by selector shows its records; one whose page is gone says so instead of looking forever", async () => {
    const { container, sock } = await mount({ live: LIVE });
    fireEvent.click(screen.getByText("● Open your app live"));
    const item = (id: string) => ({ kind: "pick", id, url: "http://127.0.0.1:7000/", note: "", element: { ...EL, source: undefined } });
    const pick = (ids: string[], load: string) => fromFrame(container, { vc: "live", type: "annotations", load, items: ids.map(item) });
    const rec = { id: "0001", topic: "toolbar", picked: ["Icons (b)"], recommended: [], followed: null, mockup: true, rows: [{ id: "save", label: "Save", selector: "#save" }] };
    await pick(["pick-1"], "a");
    expect(sent.filter((m) => m.type === "live-why")).toEqual([{ type: "live-why", pick: "pick-1", load: "a" }]);
    await sock.push({ type: "live-why-result", pick: "pick-1", via: "selector", records: [rec], note: null });
    await fromFrame(container, { vc: "live", type: "match", pick: "pick-1", hits: ["0001:save"] });
    const cards = () => Array.from(container.querySelectorAll(".live-why")).map((c) => c.textContent);
    expect(cards()[0]).toContain("Decision 0001 · toolbar");
    // A second pick, then the page navigates before the answer comes: nothing in view to match against.
    await pick(["pick-1", "pick-2"], "a");
    await fromFrame(container, { vc: "live", type: "annotations", load: "b", items: [] });
    await sock.push({ type: "live-why-result", pick: "pick-2", via: "selector", records: [rec], note: null });
    expect(cards()).toEqual([expect.stringContaining("Decision 0001"), "Its page is no longer open, so it cannot be matched. Pick it again on that page to see its decision."]);
  });
});
