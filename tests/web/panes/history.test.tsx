// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_USAGE, type SessionSummary } from "../../../src/shared/protocol";
import { ago, groupByFolder, HistoryPanel } from "../../../src/web/panes/HistoryPanel";
import { AppHotkeysRoot } from "../../../src/web/chrome/hotkeys";
import { initialState, reduce, type Action } from "../../../src/web/state/state";

const A = "11111111-2222-3333-4444-555555555555";
const B = "66666666-7777-8888-9999-aaaaaaaaaaaa";
const sessions: SessionSummary[] = [
  { sessionId: B, title: "Other project work", cwd: "/p/other", lastModified: 2000, gitBranch: "feat" },
  { sessionId: A, title: "This one", cwd: "/p/here", lastModified: 1000, gitBranch: null },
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
    const props = { sessions, current: A, currentCwd: "/p/here", preview: null, onPreview: vi.fn(), onContinue: vi.fn(), onNew: vi.fn(), onClose: vi.fn(), ...over };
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
});
