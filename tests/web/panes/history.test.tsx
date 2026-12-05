// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_USAGE, type SessionSummary } from "../../../src/shared/protocol";
import "../setup-ui-sdk";
import { ago, filterSessions, groupByFolder, groupByTime, HistoryPanel, talkOnly } from "../../../src/web/panes/HistoryPanel";
import { AppHotkeysRoot } from "../../../src/web/chrome/Hotkeys";
import { initialState, reduce, type Action } from "../../../src/web/state/state";

const A = "11111111-2222-3333-4444-555555555555";
const B = "66666666-7777-8888-9999-aaaaaaaaaaaa";
const C = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff";
const now = Date.now();
// Both active a moment ago, so both are Today; B is the newer one.
const sessions: SessionSummary[] = [
  { sessionId: B, title: "Other project work", cwd: "/p/other", lastModified: now - 1000, gitBranch: "feat", screens: 2 },
  { sessionId: A, title: "This one", cwd: "/p/here", lastModified: now - 2000, gitBranch: null, screens: 0 },
];

describe("history state", () => {
  it("stores the list and the preview, and a new thread drops the old sent screen", () => {
    let s = reduce(initialState, { type: "sessions", sessions, current: A });
    expect(s.sessions).toEqual({ list: sessions, current: A });
    s = reduce(s, { type: "session-preview", sessionId: B, cwd: "/p/other", messages: [] });
    expect(s.preview?.sessionId).toBe(B);
    const sent = { ...s, threadId: "t1", sentScreen: { id: "x", file: "a.html", url: "/x" } as never };
    const hello = { type: "hello", context: { cwd: "/p/other", forkOf: B, sessionId: null }, auth: "starting", threadId: "t2", messages: [], cards: [], openScreens: [], busy: false, handover: null, stopped: false, usage: EMPTY_USAGE } satisfies Extract<Action, { type: "hello" }>;
    expect(reduce(sent, hello).sentScreen).toBeNull();
    expect(reduce(sent, { ...hello, threadId: "t1" }).sentScreen).not.toBeNull();
    expect(reduce(s, { type: "session-matches", query: "q", matches: [{ sessionId: A, snippet: "s" }] }).sessionMatches).toEqual({ query: "q", matches: [{ sessionId: A, snippet: "s" }] });
  });

  it("an error while a preview is pending is that preview's; the preview arriving clears it", () => {
    let s = reduce(initialState, { type: "preview-requested", sessionId: A });
    s = reduce(s, { type: "error", message: "gone" });
    expect(s.previewRequest).toEqual({ sessionId: A, error: "gone" });
    expect(s.error).toBe("gone");
    expect(reduce(s, { type: "error", message: "later" }).previewRequest?.error).toBe("gone");
    s = reduce(s, { type: "preview-requested", sessionId: A });
    expect(s.previewRequest).toEqual({ sessionId: A, error: null });
    expect(reduce(s, { type: "session-preview", sessionId: A, cwd: "/p", messages: [] }).previewRequest).toBeNull();
    expect(reduce(initialState, { type: "error", message: "x" }).previewRequest).toBeNull();
  });

  it("orders folders with the current one first, and reads times plainly", () => {
    expect(groupByFolder(sessions, "/p/here").map(([cwd]) => cwd)).toEqual(["/p/here", "/p/other"]);
    expect(ago(0, 30_000)).toBe("just now");
    expect(ago(0, 2 * 3600_000)).toBe("2 h ago");
  });

  it("groups by time: Today, This week, Older, newest first, empty groups left out", () => {
    const noon = new Date(2026, 11, 4, 12).getTime();
    const at = (id: string, t: number): SessionSummary => ({ sessionId: id, title: id, cwd: "/p", lastModified: t, gitBranch: null, screens: 0 });
    const list = [at("old", noon - 30 * 86_400_000), at("morning", noon - 3600_000), at("tuesday", noon - 2 * 86_400_000), at("lunch", noon - 60_000)];
    expect(groupByTime(list, noon).map(([k, l]) => [k, l.map((s) => s.sessionId)])).toEqual([
      ["Today", ["lunch", "morning"]],
      ["This week", ["tuesday"]],
      ["Older", ["old"]],
    ]);
    expect(groupByTime([at("x", noon - 60_000)], noon).map(([k]) => k)).toEqual(["Today"]);
  });

  it("talk only keeps the user's messages and Claude's text", () => {
    const got = talkOnly([
      { id: "u", role: "user", parts: [{ type: "text", content: "hi" }] },
      { id: "a", role: "assistant", parts: [{ type: "tool-call", id: "c", name: "Read", arguments: "{}", state: "input-complete" }, { type: "text", content: "done" }] },
      { id: "t", role: "assistant", parts: [{ type: "tool-call", id: "d", name: "Bash", arguments: "{}", state: "input-complete" }] },
      { id: "s", role: "system", parts: [{ type: "text", content: "notice" }] },
    ] as never);
    expect(got.map((m) => [m.id, m.parts.length])).toEqual([
      ["u", 1],
      ["a", 1],
    ]);
  });
});

describe("HistoryPanel", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  const panel = (over: Partial<Parameters<typeof HistoryPanel>[0]> = {}) => {
    const props = { sessions, current: A, currentCwd: "/p/here", preview: null, matches: null, onPreview: vi.fn(), onSearch: vi.fn(), onContinue: vi.fn(), onNew: vi.fn(), onClose: vi.fn(), ...over };
    const view = render(
      <AppHotkeysRoot>
        <HistoryPanel {...props} />
      </AppHotkeysRoot>,
    );
    return { ...props, view };
  };
  const box = () => screen.getByLabelText("Search sessions");
  const titles = () => [...document.querySelectorAll(".history-list .history-title")].map((e) => e.textContent);

  it("previews a session on click and forks it on Fork and continue", () => {
    const props = panel({ preview: { sessionId: B, cwd: "/p/other", messages: [{ id: "m", role: "user", parts: [{ type: "text", content: "earlier question" }] }] } });
    fireEvent.click(screen.getByText("Other project work"));
    expect(props.onPreview).toHaveBeenCalledWith(B);
    expect(screen.getByText("earlier question")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fork and continue" }));
    expect(props.onContinue).toHaveBeenCalledWith(B);
    expect(screen.getByRole("button", { name: "Forking…" }).hasAttribute("disabled")).toBe(true);
  });

  it("cannot fork the session it is in, and search filters by title, folder or branch", () => {
    panel();
    fireEvent.click(screen.getByText("This one"));
    expect(screen.getByRole("button", { name: "Fork and continue" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(box(), { target: { value: "feat" } });
    expect(titles()).toEqual(["Other project work"]);
  });

  it("lists by time with a folder chip, blue for this folder; the folder menu narrows and hides the chips", () => {
    panel();
    expect(header("Today").getAttribute("role")).toBe("treeitem");
    expect(titles()).toEqual(["Other project work", "This one"]);
    expect([...document.querySelectorAll(".history-list .history-chip.here")].map((e) => e.textContent)).toEqual(["here"]);
    expect(screen.getByText("this session")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "/p/here" } });
    expect(titles()).toEqual(["This one"]);
    expect(document.querySelector(".history-list .history-chip")).toBeNull();
  });

  it("New session calls back and names the folder; Escape closes", async () => {
    const props = panel();
    const add = screen.getByRole("button", { name: "New session" });
    expect(add.getAttribute("title")).toBe("New session in here");
    fireEvent.click(add);
    expect(props.onNew).toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  });

  it("Escape in the search box clears typed words first, then closes", async () => {
    const props = panel({ matches: { query: "zzz", matches: [] } });
    await waitFor(() => expect(document.activeElement).toBe(box()));
    fireEvent.change(box(), { target: { value: "zzz" } });
    expect(screen.getByText(/No sessions match “zzz”/)).toBeTruthy();
    fireEvent.keyDown(box(), { key: "Escape", code: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "History" })).toBeTruthy();
    expect((box() as HTMLInputElement).value).toBe("");
    fireEvent.keyDown(box(), { key: "Escape", code: "Escape" });
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  });

  it("says when there are no sessions at all", () => {
    panel({ sessions: [] });
    expect(screen.getByText("No past sessions yet.")).toBeTruthy();
  });

  it("searches conversations after a pause and lists matches with their snippet", async () => {
    const props = panel({ matches: { query: "rewind", matches: [{ sessionId: A, snippet: "…how does rewind work…" }] } });
    fireEvent.change(box(), { target: { value: " rewind " } });
    await waitFor(() => expect(props.onSearch).toHaveBeenCalledWith("rewind"));
    expect(titles()).toEqual(["This one"]);
    expect(screen.getByText("…how does rewind work…")).toBeTruthy();
  });

  it("ignores matches for other words and does not search one letter", async () => {
    const props = panel({ matches: { query: "rewind", matches: [{ sessionId: A, snippet: "rewind" }] } });
    fireEvent.change(box(), { target: { value: "rewin" } });
    expect(screen.getByText("Searching conversations…")).toBeTruthy();
    expect(screen.queryByText(/No sessions match/)).toBeNull();
    expect(document.querySelectorAll(".history-list .history-item")).toHaveLength(0);
    fireEvent.change(box(), { target: { value: "x" } });
    await new Promise((r) => setTimeout(r, 300));
    expect(props.onSearch).not.toHaveBeenCalledWith("x");
  });

  it("folds and unfolds a time group; Older starts folded with its count", () => {
    const old: SessionSummary = { sessionId: C, title: "Ancient", cwd: "/p/here", lastModified: now - 60 * 86_400_000, gitBranch: null, screens: 0 };
    panel({ sessions: [...sessions, old] });
    const older = header("Older");
    expect(older.getAttribute("aria-expanded")).toBe("false");
    expect(older.textContent).toContain("1");
    expect(screen.queryByText("Ancient")).toBeNull();
    const today = header("Today");
    const label = (g: HTMLElement) => g.querySelector<HTMLElement>(".history-group-toggle")!;
    fireEvent.click(label(today));
    expect(screen.queryByText("Other project work")).toBeNull();
    expect(today.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(label(today));
    expect(screen.getByText("Other project work")).toBeTruthy();
  });

  const key = (el: Element, k: string) => fireEvent.keyDown(el, { key: k, code: k });
  const down = (el: Element) => key(el, "ArrowDown");
  const up = (el: Element) => key(el, "ArrowUp");
  const itemOf = (id: string) => document.querySelector<HTMLElement>(`.history-item[data-session-id="${id}"]`)!;
  const header = (name: string) => document.querySelector<HTMLElement>(`.history-group[data-group="${name}"]`)!;

  it("Up and Down walk headers and sessions from the search box and preview each session", () => {
    const props = panel();
    box().focus();
    // From nothing Down picks the first session: Other project work (B), then This one (A).
    down(box());
    expect(props.onPreview).toHaveBeenLastCalledWith(B);
    down(box());
    expect(props.onPreview).toHaveBeenLastCalledWith(A);
    down(box());
    expect(props.onPreview).toHaveBeenCalledTimes(2);
    up(box());
    up(box());
    // Up from the first session lands on the Today header; the preview stays.
    expect(header("Today").querySelector(".history-group-toggle")?.classList.contains("cursor")).toBe(true);
    expect(props.onPreview).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(box());
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it("Up from nothing picks the last session; focus on a session follows the selection", () => {
    const props = panel();
    up(document.body);
    expect(props.onPreview).toHaveBeenLastCalledWith(A);
    itemOf(A).focus();
    up(itemOf(A));
    expect(document.activeElement).toBe(itemOf(B));
  });

  it("in the tree, Left goes to the group header and folds it; Right unfolds it and enters its first session", () => {
    const props = panel();
    itemOf(A).focus();
    fireEvent.click(itemOf(A));
    key(itemOf(A), "ArrowLeft");
    expect(document.activeElement).toBe(header("Today"));
    key(header("Today"), "ArrowLeft");
    expect(titles()).toEqual([]);
    expect(header("Today").getAttribute("aria-expanded")).toBe("false");
    key(header("Today"), "ArrowRight");
    expect(header("Today").getAttribute("aria-expanded")).toBe("true");
    key(header("Today"), "ArrowRight");
    expect(document.activeElement).toBe(itemOf(B));
    expect(props.onPreview).toHaveBeenLastCalledWith(B);
  });

  it("Left and Right leave the search box's caret alone while searching", () => {
    panel();
    fireEvent.change(box(), { target: { value: "this" } });
    down(box());
    key(box(), "ArrowLeft");
    expect(titles()).toEqual(["This one"]);
  });

  const enter = (el: Element) => key(el, "Enter");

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
    box().focus();
    down(box());
    enter(box());
    expect(props.onContinue).not.toHaveBeenCalled();
    expect(props.onPreview).toHaveBeenLastCalledWith(B);
    expect(document.activeElement).toBe(itemOf(B));
    enter(document.activeElement!);
    expect(props.onContinue).toHaveBeenCalledWith(B);
  });

  it("Enter in the search box with nothing picked picks the first match; the session it is in never continues", () => {
    const props = panel();
    box().focus();
    fireEvent.change(box(), { target: { value: "this" } });
    enter(box());
    expect(props.onPreview).toHaveBeenLastCalledWith(A);
    expect(document.activeElement).toBe(itemOf(A));
    enter(document.activeElement!);
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it("/ moves focus back to the search box", () => {
    panel();
    box().blur();
    fireEvent.keyDown(document.body, { key: "/", code: "Slash" });
    expect(document.activeElement).toBe(box());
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

  const toolsOnly = { sessionId: B, cwd: "/p/other", messages: [{ id: "t", role: "assistant", parts: [{ type: "tool-call", id: "c", name: "Bash", arguments: "{}", state: "input-complete" }] }] };

  it("Talk only hides tool calls, says so when nothing is left, and is remembered", () => {
    panel({ preview: toolsOnly });
    fireEvent.click(screen.getByText("Other project work"));
    expect(screen.getByRole("radiogroup", { name: "Show" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Talk only" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Only tool calls in this session. Switch to All to see them.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(document.querySelector(".history-chat .msg-tool")).not.toBeNull();
    expect(localStorage.getItem("vc.history.talkOnly")).toBe("false");
    cleanup();
    panel({ preview: toolsOnly });
    fireEvent.click(screen.getByText("Other project work"));
    expect(screen.getByRole("radio", { name: "All" }).getAttribute("aria-checked")).toBe("true");
  });

  it("shows a failed preview with Try again, which asks again", () => {
    const props = panel({ previewError: { sessionId: B, message: "ENOENT" } });
    fireEvent.click(screen.getByText("Other project work"));
    expect(screen.getByRole("alert").textContent).toContain("Could not load this conversation. Its file may have moved.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.onPreview).toHaveBeenCalledTimes(2);
  });
});

describe("filterSessions", () => {
  it("keeps metadata hits and conversation hits", () => {
    expect(filterSessions(sessions, "", new Map()).length).toBe(2);
    expect(filterSessions(sessions, "OTHER", new Map()).map((s) => s.sessionId)).toEqual([B]);
    expect(filterSessions(sessions, "zzz", new Map([[A, "zzz"]])).map((s) => s.sessionId)).toEqual([A]);
  });
});
