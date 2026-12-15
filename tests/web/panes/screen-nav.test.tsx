// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { settle } from "@ui-sdk/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../src/web/App";
import type { ScreenCard, ScreenCardOutcome, ServerMsg } from "../../../src/shared/protocol";
import { finderRows } from "../../../src/web/panes/ScreenFinder";
import { topicsOf } from "../../../src/web/state/screen-topics";
import { PHONE_QUERY } from "../../../src/web/state/useMediaQuery";
import { stubMatchMedia } from "../match-media";
import "../setup-ui-sdk";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => sessionStorage.clear());

const tick = (ms = 10) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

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

const sentB: ScreenCardOutcome = { status: "sent", choices: ["B"], commentCount: 2 };
const card = (id: string, file: string, extra: Partial<ScreenCard> = {}): ScreenCard => ({ id, file, index: 1, total: 1, url: `http://127.0.0.1:5001/cap/c/${id}`, ...extra });
// Topic 1: header (v1 sent, v2 waiting). Topic 2: nav (waiting, open first). Topic 3: empty (sent).
const h1 = card("h1", "header.html", { outcome: sentB });
const h2 = card("h2", "header-v2.html", { asker: { kind: "subagent", id: "t", label: "Explore" }, openedAt: 2 });
const n1 = card("n1", "nav.html", { asker: { kind: "main" }, openedAt: 1 });
const e1 = card("e1", "empty.html", { outcome: { status: "sent", choices: ["A"], commentCount: 0 } });
const screens = [h1, n1, h2, e1];
const hello = (extra: Record<string, unknown> = {}) =>
  ({ type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t1", messages: [], cards: [], openScreens: [n1, h2], screens, busy: false, handover: null, stopped: false, ...extra }) as unknown as ServerMsg;

async function start() {
  const sock = fakeSocket();
  const view = render(<App />);
  await tick();
  await sock.push(hello());
  await tick();
  return { ...view, sock };
}

const visible = () => document.querySelector<HTMLElement>(".pane:not([hidden])")!;
const at = () => visible().querySelector(".steps-count")?.textContent;
const src = () => visible().querySelector("iframe.screen-frame")?.getAttribute("src");
const press = (key: string, code: string) => fireEvent.keyDown(document.body, { key, code });

describe("topic steps", () => {
  it("count topics; a step lands on the topic's waiting version and opens it to answer", async () => {
    await start();
    expect(src()).toBe(n1.url);
    expect(at()).toBe("02 / 03");
    fireEvent.click(within(visible()).getByRole("button", { name: "Previous topic" }));
    await tick();
    // header-v2 waits: the inbox screen opens to answer, not as a read-only preview.
    expect(src()).toBe(h2.url);
    expect(visible().classList.contains("preview")).toBe(false);
    expect(at()).toBe("01 / 03");
    expect(visible().querySelector(".frame-cap")?.textContent).toBe("01 / 03 ▾· header · v2 of 2");
  });
});

describe("the strip and the version fan", () => {
  it("is closed at the start; the frame number opens it with one frame per topic", async () => {
    await start();
    expect(document.querySelector(".strip")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Topic 2 of 3: show the strip/ }));
    const strip = screen.getByRole("toolbar", { name: "Screens by topic" });
    const frames = within(strip).getAllByRole("button").filter((b) => b.classList.contains("strip-frame"));
    expect(frames.map((f) => f.getAttribute("aria-label"))).toEqual(["01 header, 2 versions, waiting", "02 nav, waiting", "03 empty, sent A"]);
    expect(frames.map((f) => f.querySelector(".frame-meta")?.textContent)).toEqual(["01v2", "02", "03✓ A"]);
    expect(frames[1]!.getAttribute("aria-current")).toBe("true");
    expect(frames[0]!.classList.contains("stack")).toBe(true);
    // The waiting dot has a name of its own.
    expect(within(frames[1]!).getByRole("img", { hidden: true, name: "waiting" })).toBeTruthy();
    expect(within(strip).getByRole("button", { name: "⊞ Sheet" }).querySelector(".kbd")?.textContent).toBe("S");
  });

  it("a stack fans its versions out; a sent one opens read-only and the fan closes, focus back on the stack", async () => {
    await start();
    fireEvent.click(screen.getByRole("button", { name: /show the strip/ }));
    const stack = screen.getByRole("button", { name: /^01 header/ });
    stack.focus();
    fireEvent.click(stack);
    await act(settle);
    const fan = screen.getByRole("toolbar", { name: "Versions of header" });
    const versions = within(fan).getAllByRole("button");
    expect(versions.map((v) => v.getAttribute("aria-label"))).toEqual(["v1 of header, sent B, 2 comments", "v2 of header, waiting"]);
    expect(versions[0]!.querySelector(".frame-meta")?.textContent).toBe("v1✎2✓ B");
    fireEvent.click(versions[0]!);
    await act(settle);
    expect(screen.queryByRole("toolbar", { name: "Versions of header" })).toBeNull();
    expect(src()).toBe(h1.url);
    expect(visible().classList.contains("preview")).toBe(true);
    // The strip stays open in the preview pane, with the same frames.
    expect(within(visible()).getByRole("toolbar", { name: "Screens by topic" })).toBeTruthy();
  });

  it("Escape closes the fan and leaves maximize as it was", async () => {
    await start();
    // The waiting screen already closed the chat drawer, which is what maximize is.
    expect(document.querySelector(".body.max")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /show the strip/ }));
    fireEvent.click(screen.getByRole("button", { name: /^01 header/ }));
    await act(settle);
    const v1 = within(screen.getByRole("toolbar", { name: "Versions of header" })).getAllByRole("button")[0]!;
    fireEvent.keyDown(v1, { key: "Escape", code: "Escape" });
    await act(settle);
    expect(screen.queryByRole("toolbar", { name: "Versions of header" })).toBeNull();
    expect(document.querySelector(".body.max")).not.toBeNull();
  });
});

describe("the sheet", () => {
  it("S grows the strip into the sheet; the frame stays mounted; a click opens a screen and shrinks it back", async () => {
    await start();
    const frame = visible().querySelector("iframe.screen-frame");
    press("s", "KeyS");
    expect(visible().classList.contains("sheet-open")).toBe(true);
    expect(visible().querySelector(".pane-file")?.textContent).toBe("Sheet · 4 screens in 3 topics");
    expect(within(visible()).getByRole("button", { name: "⊟ Strip" }).getAttribute("aria-pressed")).toBe("true");
    // The waiting screen's frame is the same element: its picks survive.
    expect(visible().querySelector("iframe.screen-frame")).toBe(frame);
    const rows = within(screen.getByRole("region", { name: "Every screen, by topic" })).getAllByRole("group");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["01 header", "02 nav", "03 empty"]);
    expect(document.querySelector(".sheet-topic")?.textContent).toBe("header01 · 2 versions");
    // S again shrinks it back to the strip.
    press("s", "KeyS");
    expect(visible().classList.contains("sheet-open")).toBe(false);
    expect(document.querySelector(".strip")).not.toBeNull();
    press("s", "KeyS");
    fireEvent.click(within(screen.getByRole("group", { name: "03 empty" })).getByRole("button"));
    await tick();
    expect(src()).toBe(e1.url);
    expect(visible().classList.contains("sheet-open")).toBe(false);
    expect(document.querySelector(".strip")).not.toBeNull();
  });

  it("Escape shrinks the sheet and keeps maximize", async () => {
    await start();
    press("s", "KeyS");
    press("Escape", "Escape");
    expect(visible().classList.contains("sheet-open")).toBe(false);
    expect(document.querySelector(".body.max")).not.toBeNull();
  });
});

describe("the Go to finder", () => {
  it("G S opens it with focus in the field; typing and chips filter; Enter opens the row", async () => {
    await start();
    press("g", "KeyG");
    press("s", "KeyS");
    await act(settle);
    const input = screen.getByRole("combobox", { name: "Name or number" });
    expect(document.activeElement).toBe(input);
    // G S did not also toggle the sheet.
    expect(visible().classList.contains("sheet-open")).toBe(false);
    const rows = () => [...document.querySelectorAll(".finder-row")].map((o) => o.textContent);
    expect(rows()).toEqual(["01header-v2.htmlv2 · waiting", "01header.htmlv1 · ✓ B", "02nav.htmlv1 · waiting", "03empty.htmlv1 · ✓ A"]);
    fireEvent.change(input, { target: { value: "head" } });
    await act(settle);
    expect(rows()).toEqual(["01header-v2.htmlv2 · waiting", "01header.htmlv1 · ✓ B"]);
    expect(document.querySelector(".finder-row b")?.textContent).toBe("head");
    fireEvent.click(screen.getByRole("button", { name: "Sent" }));
    await act(settle);
    expect(rows()).toEqual(["01header.htmlv1 · ✓ B"]);
    fireEvent.keyDown(input, { key: "Enter" });
    await act(settle);
    expect(screen.queryByRole("combobox", { name: "Name or number" })).toBeNull();
    expect(src()).toBe(h1.url);
  });

  it("says when nothing matches; S typed in the field stays typing", async () => {
    await start();
    fireEvent.click(screen.getByRole("button", { name: "⌕ Go to" }));
    await act(settle);
    const input = screen.getByRole("combobox", { name: "Name or number" });
    fireEvent.keyDown(input, { key: "s", code: "KeyS" });
    expect(visible().classList.contains("sheet-open")).toBe(false);
    fireEvent.change(input, { target: { value: "zz" } });
    await act(settle);
    expect(screen.getByText("No screens match")).toBeTruthy();
  });

  it("Escape closes it at once while maximized; maximize stays and focus returns to ⌕ Go to", async () => {
    await start();
    const button = screen.getByRole("button", { name: "⌕ Go to" });
    expect(button.querySelector(".kbd")?.textContent).toBe("G S");
    button.focus();
    fireEvent.click(button);
    await act(settle);
    const input = screen.getByRole("combobox", { name: "Name or number" });
    fireEvent.change(input, { target: { value: "nav" } });
    fireEvent.keyDown(input, { key: "Escape", code: "Escape" });
    await act(settle);
    expect(screen.queryByRole("combobox", { name: "Name or number" })).toBeNull();
    expect(document.querySelector(".body.max")).not.toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("matches topic numbers and file names; chips let their own screens through", () => {
    const topics = topicsOf(screens);
    const files = (q: string, f: Parameters<typeof finderRows>[3] = []) => finderRows(topics, [n1, h2], q, f).map((r) => r.card.file);
    // "2" is topic 2 and part of header-v2's name.
    expect(files("2")).toEqual(["header-v2.html", "nav.html"]);
    expect(files("03")).toEqual(["empty.html"]);
    expect(files("HTML", ["commented"])).toEqual(["header.html"]);
    expect(files("", ["waiting", "sent"])).toHaveLength(4);
  });
});

describe("a topic's second version", () => {
  it("turns the focused strip frame into a stack and keeps focus on it", async () => {
    const { sock } = await start();
    fireEvent.click(screen.getByRole("button", { name: /Topic 2 of 3: show the strip/ }));
    const frame = () => within(screen.getByRole("toolbar", { name: "Screens by topic" })).getByRole("button", { name: /^02 nav/ });
    frame().focus();
    expect(frame().classList.contains("stack")).toBe(false);
    const n2 = card("n2", "nav-v2.html", { asker: { kind: "subagent", id: "t", label: "Explore" }, openedAt: 3 });
    await sock.push({ type: "screen", screen: n2 });
    await tick();
    expect(frame().classList.contains("stack")).toBe(true);
    expect(document.activeElement).toBe(frame());
  });
});

describe("the sheet and finder give way", () => {
  it("a new screen from Claude closes the sheet and shows the screen", async () => {
    const { sock } = await start();
    press("s", "KeyS");
    await act(settle);
    expect(screen.queryByRole("region", { name: "Every screen, by topic" })).not.toBeNull();
    const z1 = card("z1", "zebra.html", { asker: { kind: "main" }, openedAt: 3 });
    await sock.push({ type: "screen", screen: z1 });
    await tick();
    expect(screen.queryByRole("region", { name: "Every screen, by topic" })).toBeNull();
    expect(src()).toBe(z1.url);
  });

  it("letter keys on the finder's chips stay in the finder (L does not open Live)", async () => {
    await start();
    fireEvent.click(screen.getByRole("button", { name: "⌕ Go to" }));
    await act(settle);
    const chip = screen.getByRole("button", { name: "Sent" });
    chip.focus();
    fireEvent.keyDown(chip, { key: "l", code: "KeyL" });
    await act(settle);
    expect(screen.queryByRole("combobox", { name: "Name or number" })).not.toBeNull();
    expect(visible().querySelector("iframe.screen-frame")).not.toBeNull();
  });
});

describe("on the phone", () => {
  beforeEach(() => void stubMatchMedia([PHONE_QUERY]));

  async function startPhone() {
    const view = await start();
    fireEvent.click(screen.getByRole("tab", { name: /Screen/ }));
    await tick();
    return view;
  }

  it("the bar's Screen tab counts topics", async () => {
    await start();
    expect(screen.getByRole("tab", { name: /Screen/ }).textContent).toContain("02/03");
  });

  it("⌕ Go to sits after ▭ Draw and before ⇆ Compare", async () => {
    await startPhone();
    // header-v2 has an earlier version, so ⇆ Compare shows.
    fireEvent.click(within(visible()).getByRole("button", { name: "Previous topic" }));
    await tick();
    const actions = [...visible().querySelectorAll(".pane-actions > button")].map((b) => b.textContent ?? "");
    const at = (label: string) => actions.findIndex((t) => t.startsWith(label));
    expect(at("▭ Draw")).toBeGreaterThanOrEqual(0);
    expect(at("⌕ Go to")).toBe(at("▭ Draw") + 1);
    expect(at("⇆ Compare")).toBeGreaterThan(at("⌕ Go to"));
  });

  it("the sheet's topic line drops the word: 01 · 2", async () => {
    await startPhone();
    fireEvent.click(screen.getByRole("button", { name: /Topic 2 of 3: show the strip/ }));
    fireEvent.click(screen.getByRole("button", { name: /Sheet/ }));
    expect(visible().querySelector(".sheet-topic")?.textContent).toBe("header01 · 2");
    expect(visible().querySelector(".pane-file")?.textContent).toBe("Sheet · 4 screens");
  });

  it("opens the finder as a panel with a title and ✕; a pick opens the screen and closes it", async () => {
    await startPhone();
    const frame = visible().querySelector("iframe.screen-frame");
    fireEvent.click(screen.getByRole("button", { name: "⌕ Go to" }));
    await act(settle);
    const panel = screen.getByRole("dialog", { name: "Go to screen" });
    expect(within(panel).getByRole("heading", { name: "Go to screen" })).toBeTruthy();
    // The pane stays mounted under the panel.
    expect(frame?.isConnected).toBe(true);
    const input = within(panel).getByRole("combobox", { name: "Name or number" });
    fireEvent.change(input, { target: { value: "empty" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
    await act(settle);
    expect(screen.queryByRole("dialog", { name: "Go to screen" })).toBeNull();
    expect(src()).toBe(e1.url);
  });

  it("✕ closes the panel and keeps the screen", async () => {
    await startPhone();
    fireEvent.click(screen.getByRole("button", { name: "⌕ Go to" }));
    await act(settle);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Go to screen" })).getByRole("button", { name: "Close" }));
    await act(settle);
    expect(screen.queryByRole("dialog", { name: "Go to screen" })).toBeNull();
    expect(src()).toBe(n1.url);
  });

  it("the sheet keeps the pane's frame mounted", async () => {
    await startPhone();
    const frame = visible().querySelector("iframe.screen-frame");
    fireEvent.click(screen.getByRole("button", { name: /Topic 2 of 3: show the strip/ }));
    fireEvent.click(screen.getByRole("button", { name: /Sheet/ }));
    expect(screen.getByRole("region", { name: "Every screen, by topic" })).toBeTruthy();
    expect(visible().querySelector("iframe.screen-frame")).toBe(frame);
  });
});

describe("G G keeps working beside G S", () => {
  it("G G does not open the finder", async () => {
    await start();
    press("g", "KeyG");
    press("g", "KeyG");
    await act(settle);
    expect(screen.queryByRole("combobox", { name: "Name or number" })).toBeNull();
  });
});
