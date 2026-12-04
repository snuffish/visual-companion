// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_USAGE, type SessionSummary } from "../../../src/shared/protocol";
import { ago, filterSessions, groupByFolder, HistoryPanel } from "../../../src/web/panes/HistoryPanel";
import { AppHotkeysRoot } from "../../../src/web/chrome/Hotkeys";
import { initialState, reduce, type Action } from "../../../src/web/state/state";

const A = "11111111-2222-3333-4444-555555555555";
const B = "66666666-7777-8888-9999-aaaaaaaaaaaa";
const sessions: SessionSummary[] = [
  { sessionId: B, title: "Other project work", cwd: "/p/other", lastModified: 2000, gitBranch: "feat", screens: 2 },
  { sessionId: A, title: "This one", cwd: "/p/here", lastModified: 1000, gitBranch: null, screens: 0 },
];

describe("history state", () => {
  it("stores the list and the preview, and a new thread drops the old sent screen", () => {
    let s = reduce(initialState, { type: "sessions", sessions, current: A });
    expect(s.sessions).toEqual({ list: sessions, current: A });
    s = reduce(s, { type: "session-preview", sessionId: B, cwd: "/p/other", messages: [] });
    expect(s.preview?.sessionId).toBe(B);
    const sent = { ...s, threadId: "t1", sentScreen: { id: "x", file: "a.html", url: "/x" } as never };
    const hello = { type: "hello", context: { cwd: "/p/other", forkOf: B, sessionId: null }, auth: "starting", threadId: "t2", messages: [], cards: [], screen: null, busy: false, handover: null, stopped: false, usage: EMPTY_USAGE } satisfies Extract<Action, { type: "hello" }>;
    expect(reduce(sent, hello).sentScreen).toBeNull();
    expect(reduce(sent, { ...hello, threadId: "t1" }).sentScreen).not.toBeNull();
    expect(reduce(s, { type: "session-matches", query: "q", matches: [{ sessionId: A, snippet: "s" }] }).sessionMatches).toEqual({ query: "q", matches: [{ sessionId: A, snippet: "s" }] });
  });

  it("groups by folder with the current folder first, and reads times plainly", () => {
    expect(groupByFolder(sessions, "/p/here").map(([cwd]) => cwd)).toEqual(["/p/here", "/p/other"]);
    expect(ago(0, 30_000)).toBe("just now");
    expect(ago(0, 2 * 3600_000)).toBe("2 h ago");
  });
});

describe("HistoryPanel", () => {
  afterEach(cleanup);

  const panel = (over: Partial<Parameters<typeof HistoryPanel>[0]> = {}) => {
    const props = { sessions, current: A, currentCwd: "/p/here", preview: null, matches: null, onPreview: vi.fn(), onSearch: vi.fn(), onContinue: vi.fn(), onNew: vi.fn(), onClose: vi.fn(), ...over };
    render(
      <AppHotkeysRoot>
        <HistoryPanel {...props} />
      </AppHotkeysRoot>,
    );
    return props;
  };

  it("previews a session on click and continues it on Continue here", () => {
    const props = panel({ preview: { sessionId: B, cwd: "/p/other", messages: [{ id: "m", role: "user", parts: [{ type: "text", content: "earlier question" }] }] } });
    fireEvent.click(screen.getByText("Other project work"));
    expect(props.onPreview).toHaveBeenCalledWith(B);
    expect(screen.getByText("earlier question")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue here" }));
    expect(props.onContinue).toHaveBeenCalledWith(B);
    expect(screen.getByRole("button", { name: "Switching…" }).hasAttribute("disabled")).toBe(true);
  });

  it("cannot continue the session it is in, and search filters by title, folder or branch", () => {
    panel();
    fireEvent.click(screen.getByText("This one"));
    expect(screen.getByRole("button", { name: "Continue here" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByPlaceholderText(/Search sessions/), { target: { value: "feat" } });
    const titles = [...document.querySelectorAll(".history-list .history-title")].map((e) => e.textContent);
    expect(titles).toEqual(["Other project work"]);
  });

  it("New session and Escape call back", () => {
    const props = panel();
    fireEvent.click(screen.getByText(/New session in here/));
    expect(props.onNew).toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    expect(props.onClose).toHaveBeenCalled();
  });

  it("Escape closes it while the search box has focus", () => {
    const props = panel();
    const box = screen.getByPlaceholderText(/Search sessions/);
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key: "Escape", code: "Escape" });
    expect(props.onClose).toHaveBeenCalled();
  });

  it("searches conversations after a pause and lists matches with their snippet", async () => {
    const props = panel({ matches: { query: "rewind", matches: [{ sessionId: A, snippet: "…how does rewind work…" }] } });
    fireEvent.change(screen.getByPlaceholderText(/Search sessions/), { target: { value: " rewind " } });
    await waitFor(() => expect(props.onSearch).toHaveBeenCalledWith("rewind"));
    const titles = [...document.querySelectorAll(".history-list .history-title")].map((e) => e.textContent);
    expect(titles).toEqual(["This one"]);
    expect(screen.getByText("…how does rewind work…")).toBeTruthy();
  });

  it("ignores matches for other words and does not search one letter", async () => {
    const props = panel({ matches: { query: "rewind", matches: [{ sessionId: A, snippet: "rewind" }] } });
    fireEvent.change(screen.getByPlaceholderText(/Search sessions/), { target: { value: "rewin" } });
    expect(screen.getByText("Searching conversations…")).toBeTruthy();
    expect(screen.queryByText("No sessions match.")).toBeNull();
    expect(document.querySelectorAll(".history-list .history-item")).toHaveLength(0);
    fireEvent.change(screen.getByPlaceholderText(/Search sessions/), { target: { value: "x" } });
    await new Promise((r) => setTimeout(r, 300));
    expect(props.onSearch).not.toHaveBeenCalledWith("x");
  });

  it("collapses and expands a folder group", () => {
    panel();
    const toggle = screen.getByRole("button", { name: /other/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(screen.queryByText("Other project work")).toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("1");
    fireEvent.click(toggle);
    expect(screen.getByText("Other project work")).toBeTruthy();
  });

  const down = (el: Element) => fireEvent.keyDown(el, { key: "ArrowDown", code: "ArrowDown" });
  const up = (el: Element) => fireEvent.keyDown(el, { key: "ArrowUp", code: "ArrowUp" });

  it("Up and Down step through the listed sessions from the search box and preview each one", () => {
    const props = panel();
    const box = screen.getByPlaceholderText(/Search sessions/);
    // The current folder's group comes first: This one (A), then Other project work (B).
    down(box);
    expect(props.onPreview).toHaveBeenLastCalledWith(A);
    down(box);
    expect(props.onPreview).toHaveBeenLastCalledWith(B);
    down(box);
    expect(props.onPreview).toHaveBeenCalledTimes(2);
    up(box);
    expect(props.onPreview).toHaveBeenLastCalledWith(A);
    expect(document.activeElement).toBe(box);
    expect(document.querySelector(".history-item.selected")?.getAttribute("data-session-id")).toBe(A);
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it("Up from nothing picks the last session; focus on a session follows the selection; collapsed groups are skipped", () => {
    const props = panel();
    up(document.body);
    expect(props.onPreview).toHaveBeenLastCalledWith(B);
    const item = document.querySelector<HTMLElement>(`.history-item[data-session-id="${B}"]`)!;
    item.focus();
    up(item);
    expect(document.activeElement).toBe(document.querySelector(`.history-item[data-session-id="${A}"]`));
    fireEvent.click(screen.getByRole("button", { name: /other/ }));
    down(document.body);
    expect(props.onPreview).toHaveBeenLastCalledWith(A);
  });

  const enter = (el: Element) => fireEvent.keyDown(el, { key: "Enter", code: "Enter" });
  const itemOf = (id: string) => document.querySelector<HTMLElement>(`.history-item[data-session-id="${id}"]`)!;

  it("Enter picks a focused session, then continues the picked one", () => {
    const props = panel();
    const item = itemOf(B);
    item.focus();
    enter(item);
    expect(props.onPreview).toHaveBeenCalledWith(B);
    expect(props.onContinue).not.toHaveBeenCalled();
    enter(item);
    expect(props.onContinue).toHaveBeenCalledWith(B);
  });

  it("Enter in the search box moves to the picked session, never continuing it", () => {
    const props = panel();
    const box = screen.getByPlaceholderText(/Search sessions/);
    down(box);
    down(box);
    enter(box);
    expect(props.onContinue).not.toHaveBeenCalled();
    expect(props.onPreview).toHaveBeenLastCalledWith(B);
    expect(document.activeElement).toBe(itemOf(B));
    enter(document.activeElement!);
    expect(props.onContinue).toHaveBeenCalledWith(B);
  });

  it("Enter in the search box with nothing picked picks the first match; the session it is in never continues", () => {
    const props = panel();
    const box = screen.getByPlaceholderText(/Search sessions/);
    fireEvent.change(box, { target: { value: "this" } });
    enter(box);
    expect(props.onPreview).toHaveBeenLastCalledWith(A);
    expect(document.activeElement).toBe(itemOf(A));
    enter(document.activeElement!);
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it("/ moves focus back to the search box", () => {
    panel();
    const box = screen.getByPlaceholderText(/Search sessions/);
    box.blur();
    fireEvent.keyDown(document.body, { key: "/", code: "Slash" });
    expect(document.activeElement).toBe(box);
  });

  it("marks sessions that showed screens, in the list and the preview", () => {
    panel();
    expect(itemOf(B).querySelector(".history-screens")?.getAttribute("aria-label")).toBe("2 screens");
    expect(itemOf(A).querySelector(".history-screens")).toBeNull();
    fireEvent.click(screen.getByText("Other project work"));
    expect(document.querySelector(".history-preview .history-screens")?.textContent).toContain("2");
  });

  it("scrolls a loaded conversation to its end", () => {
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    panel({ preview: { sessionId: B, cwd: "/p/other", messages: [{ id: "m", role: "user", parts: [{ type: "text", content: "q" }] }] } });
    fireEvent.click(screen.getByText("Other project work"));
    expect(document.querySelector<HTMLElement>(".history-chat")!.scrollTop).toBe(900);
    height.mockRestore();
  });
});

describe("filterSessions", () => {
  it("keeps metadata hits and conversation hits", () => {
    expect(filterSessions(sessions, "", new Map()).length).toBe(2);
    expect(filterSessions(sessions, "OTHER", new Map()).map((s) => s.sessionId)).toEqual([B]);
    expect(filterSessions(sessions, "zzz", new Map([[A, "zzz"]])).map((s) => s.sessionId)).toEqual([A]);
  });
});
