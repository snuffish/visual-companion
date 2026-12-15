// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { settle } from "@ui-sdk/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QuestionCard, ScreenCard } from "../../../src/shared/protocol";
import { App } from "../../../src/web/App";
import "../setup-ui-sdk";
import { ApprovalCardView } from "../../../src/web/chat/ApprovalCard";
import { BackToCliDialog } from "../../../src/web/chrome/BackToCliDialog";
import { AppHotkeysRoot } from "../../../src/web/chrome/Hotkeys";
import { HandoverPage } from "../../../src/web/chrome/HandoverPage";
import { liveMessage, previewDoc, screenMessage, screenOrigin } from "../../../src/shared/frame-protocol";
import { QuestionPane, QuestionPrompt } from "../../../src/web/panes/QuestionPane";
import { ScreenPane } from "../../../src/web/panes/ScreenPane";

afterEach(cleanup);

const card: ScreenCard = { id: "s1", file: "header-styles.html", index: 2, total: 2, url: "/cap/c/s1" };

describe("web sandbox", () => {
  it("screen iframe has no sandbox attribute: the screen port's origin isolates it", () => {
    // The Claude desktop app's browser never loads a sandboxed iframe (2026-12-03).
    const remote: ScreenCard = { ...card, url: "http://127.0.0.1:5001/cap/c/s1" };
    const { container } = render(<ScreenPane screen={remote} disabled={false} onSend={() => {}} onEvent={() => {}} />, { wrapper: AppHotkeysRoot });
    const frame = container.querySelector("iframe")!;
    expect(frame.hasAttribute("sandbox")).toBe(false);
    expect(frame.getAttribute("src")).toBe("http://127.0.0.1:5001/cap/c/s1");
  });

  it("parent messages go only to the screen's origin", () => {
    const remote: ScreenCard = { ...card, url: "http://127.0.0.1:5001/cap/c/s1" };
    expect(screenOrigin(remote.url)).toBe("http://127.0.0.1:5001");
    const { container } = render(<ScreenPane screen={remote} disabled={false} onSend={() => {}} onEvent={() => {}} />, { wrapper: AppHotkeysRoot });
    const win = container.querySelector("iframe")!.contentWindow!;
    const spy = vi.spyOn(win, "postMessage").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "✎ Comment" }));
    expect(spy).toHaveBeenCalledWith({ vc: "parent", type: "comment-mode", on: true }, "http://127.0.0.1:5001");
  });

  it("question previews: sandbox with no permissions and a no-network CSP", () => {
    const q: QuestionCard = {
      id: "q1",
      kind: "question",
      questions: [{ question: "Which?", header: "Empty state", multiSelect: false, options: [{ label: "Checklist", description: "3 steps", preview: "<b>hi</b>" }] }],
    };
    const { container } = render(<QuestionPane card={q} onAnswer={() => {}} />);
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain("default-src 'none'");
    expect(previewDoc("<script>x</script>")).toContain("default-src 'none'");
  });

  it("screenMessage: only the screen frame's window at the screen origin, only screen types", () => {
    const frame = {} as Window;
    const other = {} as Window;
    const SCREEN = "http://127.0.0.1:5001";
    const ev = (source: unknown, data: unknown, origin = SCREEN) => ({ source, data, origin }) as MessageEvent;
    const state = { vc: "screen", type: "state", state: {}, summary: "" };
    expect(screenMessage(ev(frame, state), frame, SCREEN)).not.toBeNull();
    expect(screenMessage(ev(other, state), frame, SCREEN)).toBeNull();
    // The screen navigated the frame elsewhere: same window, another origin.
    expect(screenMessage(ev(frame, state, "https://evil.example"), frame, SCREEN)).toBeNull();
    expect(screenMessage(ev(frame, { vc: "screen", type: "collected", state: {}, summary: "" }, "null"), frame, SCREEN)).toBeNull();
    expect(screenMessage(ev(frame, { type: "answer", id: "a1", answer: { decision: "allow" } }), frame, SCREEN)).toBeNull();
    expect(screenMessage(ev(frame, { vc: "screen", type: "answer", id: "a1" }), frame, SCREEN)).toBeNull();
    expect(screenMessage(ev(frame, { vc: "screen", type: "state" }), null, SCREEN)).toBeNull();
  });

  it("an approve message posted by a screen never reaches the server", async () => {
    const sent: unknown[] = [];
    const ws = vi.fn(function (this: Record<string, unknown>) {
      this.readyState = 1;
      this.send = (d: string) => sent.push(JSON.parse(d));
      this.close = () => {};
      setTimeout(() => {
        (this.onopen as () => void)?.();
        (this.onmessage as (e: { data: string }) => void)?.({
          data: JSON.stringify({
            type: "hello",
            context: { cwd: "/r", forkOf: null, sessionId: null },
            auth: "subscription",
            threadId: "t1",
            messages: [],
            cards: [{ id: "a1", kind: "approval", tool: "Bash", detail: "rm -rf /", rule: null }],
            openScreens: [card],
            busy: true,
            handover: null,
            stopped: false,
          }),
        });
      });
    });
    vi.stubGlobal("WebSocket", Object.assign(ws, { OPEN: 1 }));
    const { container } = render(<App />);
    await act(() => new Promise((r) => setTimeout(r, 10)));
    const frame = container.querySelector("iframe")!;
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, origin: location.origin, data: { type: "answer", id: "a1", answer: { decision: "allow" } } }));
      window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, origin: location.origin, data: { vc: "screen", type: "answer", id: "a1" } }));
    });
    expect(sent).toEqual([]);
    expect(screen.getByText("APPROVE BASH?", { exact: false })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("keys passed up by a focused frame reach only the view hotkeys, never Send", async () => {
    const sent: unknown[] = [];
    const ws = vi.fn(function (this: Record<string, unknown>) {
      this.readyState = 1;
      this.send = (d: string) => sent.push(JSON.parse(d));
      this.close = () => {};
      setTimeout(() => {
        (this.onopen as () => void)?.();
        (this.onmessage as (e: { data: string }) => void)?.({
          data: JSON.stringify({ type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t1", messages: [], cards: [], openScreens: [card], busy: false, handover: null, stopped: false }),
        });
      });
    });
    vi.stubGlobal("WebSocket", Object.assign(ws, { OPEN: 1 }));
    try {
      const { container } = render(<App />);
      await act(() => new Promise((r) => setTimeout(r, 10)));
      const frame = container.querySelector("iframe")!;
      const body = container.querySelector(".body")!;
      const key = (data: Record<string, unknown>) =>
        act(() => window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, origin: location.origin, data: { vc: "screen", type: "key", shift: false, alt: false, ...data } })));

      // A waiting screen closes the chat drawer (the body is maximized); F opens it and closes it again.
      expect(body.classList.contains("max")).toBe(true);
      key({ key: "f", code: "KeyF" });
      expect(body.classList.contains("max")).toBe(false);
      key({ key: "f", code: "KeyF" });
      expect(body.classList.contains("max")).toBe(true);
      key({ key: "Escape", code: "Escape" });
      expect(body.classList.contains("max")).toBe(false);

      // Send is Mod+Shift+Enter; the frame cannot claim a modifier it has no field for.
      key({ key: "Enter", code: "Enter", shift: true, meta: true, ctrl: true });
      await act(() => new Promise((r) => setTimeout(r, 10)));
      expect(sent.filter((m) => (m as { type?: string }).type !== "hello")).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("new chat entries don't crash when scrollIntoView returns a Promise (Chromium)", async () => {
    const proto = Element.prototype as unknown as { scrollIntoView?: unknown };
    const original = proto.scrollIntoView;
    proto.scrollIntoView = () => Promise.resolve();
    let push: (m: unknown) => void = () => {};
    const ws = vi.fn(function (this: Record<string, unknown>) {
      this.readyState = 1;
      this.send = () => {};
      this.close = () => {};
      push = (m) => (this.onmessage as (e: { data: string }) => void)({ data: JSON.stringify(m) });
      setTimeout(() => {
        (this.onopen as () => void)?.();
        push({ type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t1", messages: [], cards: [], openScreens: [], busy: false, handover: null, stopped: false });
      });
    });
    vi.stubGlobal("WebSocket", Object.assign(ws, { OPEN: 1 }));
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => errors.push(e.error);
    window.addEventListener("error", onError);
    try {
      render(<App />);
      await act(() => new Promise((r) => setTimeout(r, 10)));
      const snapshot = (...texts: string[]) => ({
        type: "agui",
        chunk: { type: "MESSAGES_SNAPSHOT", timestamp: 1, messages: texts.map((t, i) => ({ id: `a${i}`, role: "assistant", parts: [{ type: "text", content: t }] })) },
      });
      act(() => push(snapshot("one")));
      await act(() => new Promise((r) => setTimeout(r, 10)));
      act(() => push(snapshot("one", "two")));
      await act(() => new Promise((r) => setTimeout(r, 10)));
      expect(screen.getByText("two")).toBeTruthy();
      expect(errors).toEqual([]);
    } finally {
      window.removeEventListener("error", onError);
      proto.scrollIntoView = original;
      vi.unstubAllGlobals();
    }
  });

  it("streamed output doesn't pull the chat to the bottom while the reader is scrolled up", async () => {
    const proto = Element.prototype as unknown as { scrollIntoView?: unknown };
    const original = proto.scrollIntoView;
    const scrolls = vi.fn();
    proto.scrollIntoView = scrolls;
    let push: (m: unknown) => void = () => {};
    const ws = vi.fn(function (this: Record<string, unknown>) {
      this.readyState = 1;
      this.send = () => {};
      this.close = () => {};
      push = (m) => (this.onmessage as (e: { data: string }) => void)({ data: JSON.stringify(m) });
      setTimeout(() => {
        (this.onopen as () => void)?.();
        push({ type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t1", messages: [], cards: [], openScreens: [], busy: false, handover: null, stopped: false });
      });
    });
    vi.stubGlobal("WebSocket", Object.assign(ws, { OPEN: 1 }));
    const snapshot = (...texts: string[]) => ({
      type: "agui",
      chunk: { type: "MESSAGES_SNAPSHOT", timestamp: 1, messages: texts.map((t, i) => ({ id: `a${i}`, role: "assistant", parts: [{ type: "text", content: t }] })) },
    });
    const flush = () => act(() => new Promise((r) => setTimeout(r, 10)));
    try {
      const { container } = render(<App />);
      await flush();
      const chat = container.querySelector(".chat") as HTMLDivElement;
      const at = (scrollTop: number) => {
        Object.defineProperties(chat, {
          scrollHeight: { configurable: true, value: 2000 },
          clientHeight: { configurable: true, value: 500 },
          scrollTop: { configurable: true, writable: true, value: scrollTop },
        });
        fireEvent.scroll(chat);
      };

      at(200);
      scrolls.mockClear();
      act(() => push(snapshot("one")));
      await flush();
      expect(scrolls).not.toHaveBeenCalled();

      at(1500);
      act(() => push(snapshot("one", "two")));
      await flush();
      expect(scrolls).toHaveBeenCalled();
    } finally {
      proto.scrollIntoView = original;
      vi.unstubAllGlobals();
    }
  });
});

describe("web components per Build contract", () => {
  it("approval card: header, command, session-only rule line, three buttons; deny sends the note", () => {
    const onAnswer = vi.fn();
    render(<ApprovalCardView card={{ id: "a", kind: "approval", tool: "Bash", detail: "npx playwright screenshot", rule: "Bash(npx playwright screenshot:*)" }} onAnswer={onAnswer} />);
    expect(screen.getByText("Approve Bash?")).toBeTruthy();
    expect(screen.getByText("Bash(npx playwright screenshot:*)").parentElement!.textContent).toBe("Always saves Bash(npx playwright screenshot:*) · this session only");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Allow", "Always", "Deny…"]);
    fireEvent.click(screen.getByText("Deny…"));
    fireEvent.change(screen.getByPlaceholderText(/Tell Claude why/), { target: { value: "use a temp dir" } });
    fireEvent.click(screen.getByText("Deny"));
    expect(onAnswer).toHaveBeenCalledWith({ decision: "deny", note: "use a temp dir" });
  });

  it("question pane: header, Other row and Answer send answers keyed by question", () => {
    const onAnswer = vi.fn();
    const q: QuestionCard = {
      id: "q",
      kind: "question",
      questions: [{ question: "Which empty state?", header: "Empty state", multiSelect: false, options: [{ label: "Illustration", description: "" }, { label: "Checklist", description: "" }] }],
    };
    render(<QuestionPane card={q} onAnswer={onAnswer} />);
    expect(screen.getByText("Question · Empty state")).toBeTruthy();
    expect(screen.getByText("1 of 1")).toBeTruthy();
    fireEvent.click(screen.getByText("Checklist"));
    fireEvent.click(screen.getByText("Answer"));
    expect(onAnswer).toHaveBeenCalledWith({ answers: { "Which empty state?": "Checklist" } });
  });

  const TWO: QuestionCard = {
    id: "q",
    kind: "question",
    questions: [
      { question: "First?", header: "One", multiSelect: false, options: [{ label: "A", description: "" }, { label: "A2", description: "" }] },
      { question: "Second?", header: "Two", multiSelect: false, options: [{ label: "B", description: "" }] },
    ],
  };

  it("question prompt: opens beside its stub, Esc folds it into the stub, the stub opens it again", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<QuestionPrompt card={TWO} onAnswer={onAnswer} />);
    expect(screen.getByRole("dialog", { name: "Question" })).toBeTruthy();
    // The stub shows the question and `open ›`; its place in the card is in the name and the tooltip.
    const stub = () => screen.getByRole("button", { expanded: true });
    expect(stub().textContent).toBe("First?open ›");
    expect(stub().getAttribute("aria-label")).toBe("Question 1 of 2: First?");
    expect(stub().title).toBe("Question 1 of 2, open beside the chat");
    fireEvent.click(screen.getByText("A"));
    fireEvent.click(screen.getByText("Answer"));
    expect(stub().getAttribute("aria-label")).toBe("Question 2 of 2: Second?");
    await user.click(screen.getByText("B"));
    await user.keyboard("{Escape}");
    await act(settle);
    expect(screen.queryByRole("dialog")).toBeNull();
    // Folded, not unmounted: the pick on question 2 and the answer to question 1 are still there.
    await user.click(screen.getByRole("button", { expanded: false }));
    await act(settle);
    expect((screen.getByRole("button", { name: "Answer" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByText("Answer"));
    expect(onAnswer).toHaveBeenCalledWith({ answers: { "First?": "A", "Second?": "B" } });
  });

  it("question prompt: a click or focus outside does not fold it (sticky); × does", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button>elsewhere</button>
        <QuestionPrompt card={TWO} onAnswer={() => {}} />
      </>,
    );
    await user.click(screen.getByText("A"));
    await user.click(screen.getByRole("button", { name: "elsewhere" }));
    await act(settle);
    expect(screen.getByRole("dialog", { name: "Question" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Hide the question" }));
    await act(settle);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("question options are one radio group: the arrow keys move between them and pick", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<QuestionPane card={{ ...TWO, questions: [TWO.questions[0]!] }} onAnswer={onAnswer} />);
    const group = screen.getByRole("radiogroup", { name: "One" });
    const radios = Array.from(group.querySelectorAll<HTMLElement>("[role=radio]"));
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "false"]);
    radios[0]!.focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(radios[1]);
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    fireEvent.click(screen.getByText("Answer"));
    expect(onAnswer).toHaveBeenCalledWith({ answers: { "First?": "A2" } });
  });

  it("Back to CLI confirm lists what gets denied and cancelled", () => {
    render(<BackToCliDialog cards={[{ id: "a", kind: "approval", tool: "Bash", detail: "x", rule: null }]} screenFile="header-styles.html" onStay={() => {}} onGo={() => {}} />);
    expect(screen.getByText("Stop here and continue in the terminal?")).toBeTruthy();
    expect(screen.getByText(/1 approval waiting/).textContent).toBe("1 approval waiting → denied");
    expect(screen.getByText(/waiting → /, { selector: "li:nth-child(2)" }).textContent).toBe("Screen header-styles.html waiting → cancelled (your picks so far are saved)");
    // Names stay the words; each button shows its key.
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent?.replace(b.querySelector(".kbd")?.textContent ?? "", ""))).toEqual(["Stay", "Stop and hand over"]);
    expect(screen.getByRole("button", { name: "Stay" }).querySelector(".kbd")?.textContent).toBe("Esc");
    expect(screen.getByRole("button", { name: "Stop and hand over" }).querySelector(".kbd")).not.toBeNull();
  });

  it("every button with a shortcut shows its key", () => {
    const remote: ScreenCard = { ...card, url: "http://127.0.0.1:5001/cap/c/s1" };
    render(<ScreenPane screen={remote} disabled={false} onSend={() => {}} onEvent={() => {}} onMaximize={() => {}} nav={{ index: 2, total: 2, onBack: () => {} }} />, { wrapper: AppHotkeysRoot });
    const key = (name: string) => (screen.queryByRole("button", { name }) ?? screen.getByRole("radio", { name })).querySelector(".kbd")?.textContent;
    expect(key("✎ Comment")).toBe("C");
    expect(key("▭ Draw")).toBe("D");
    expect(key("⤢ Maximize")).toBe("F");
    expect(key("Previous topic")).toMatch(/←/);
    expect(key("Next topic")).toMatch(/→/);
    expect(key("Send to Claude")).toMatch(/↵|Enter/);
    fireEvent.click(screen.getByRole("button", { name: "▭ Draw" }));
    expect(key("▭ Box")).toBe("B");
    expect(key("〰 Pen")).toBe("W");
    expect(key("↗ Arrow")).toBe("A");
  });

  it("hand-over page has the command, Copy, result path, the warning and no composer", () => {
    const { container } = render(
      <HandoverPage
        handover={{ command: "cd /r && claude --resume 7f2c91ab", cwd: "/r", sessionId: "7f2c91ab", resultPath: "/a/result.json", originalId: "3439c035-x", toOriginal: false, copyId: null, handback: null, returnTo: "cli", appUrl: "claude://resume?session=7f2c91ab", openedApp: false }}
      />,
    );
    expect(screen.getByText("Continue in your terminal")).toBeTruthy();
    expect(screen.getByText("cd /r && claude --resume 7f2c91ab")).toBeTruthy();
    expect(screen.getByText("Copy")).toBeTruthy();
    expect(screen.getByText(/older than this one/).textContent).toBe("Your original terminal session (3439c035) is older than this one: don't continue there.");
    expect(container.querySelector("textarea")).toBeNull();
  });
});

describe("liveMessage: the live frame's messages are checked against the protocol", () => {
  const frame = {} as Window;
  const LIVE = "http://127.0.0.1:7000";
  const ev = (data: unknown, source: unknown = frame, origin = LIVE) => ({ source, data, origin }) as MessageEvent;
  const el = { selector: "body > h1", text: "Hi", html: "<h1>Hi</h1>", styles: { color: "rgb(0, 0, 0)" } };

  it("takes only the live frame's window at the live origin, with known types", () => {
    expect(liveMessage(ev({ vc: "live", type: "ready", load: "a", url: `${LIVE}/`, title: "T" }), frame, LIVE)).toMatchObject({ type: "ready" });
    expect(liveMessage(ev({ vc: "live", type: "ready", load: "a", url: "/", title: "T" }, {} as Window), frame, LIVE)).toBeNull();
    // The app navigated the frame elsewhere: same window, another origin.
    expect(liveMessage(ev({ vc: "live", type: "ready", load: "a", url: "/", title: "T" }, frame, "https://evil.example"), frame, LIVE)).toBeNull();
    expect(liveMessage(ev({ vc: "screen", type: "state", state: {}, summary: "" }), frame, LIVE)).toBeNull();
    expect(liveMessage(ev({ vc: "live", type: "answer", id: "c1", answer: { decision: "allow" } }), frame, LIVE)).toBeNull();
    expect(liveMessage(ev({ vc: "live", type: "submit" }), frame, LIVE)).toBeNull();
    expect(liveMessage(ev({ vc: "live", type: "mode", mode: "pick" }), frame, LIVE)).toEqual({ vc: "live", type: "mode", mode: "pick" });
    expect(liveMessage(ev({ vc: "live", type: "mode", mode: "send" }), frame, LIVE)).toBeNull();
    expect(liveMessage(ev({ vc: "live", type: "key", key: "x".repeat(33), code: "KeyX" }), frame, LIVE)).toBeNull();
  });

  it("drops a malformed annotation and keeps the valid ones, and trims what it keeps", () => {
    const ok = { kind: "pick", id: "p1", url: `${LIVE}/`, note: "", element: el };
    expect(liveMessage(ev({ vc: "live", type: "annotations", load: "a", items: [ok] }), frame, LIVE)).toMatchObject({ items: [ok] });
    const bad = [
      { ...ok, kind: "approve" },
      { ...ok, id: "" },
      { ...ok, note: 5 },
      { ...ok, element: { ...el, html: "x".repeat(5000) } },
      { ...ok, element: { ...el, selector: undefined } },
      { kind: "draw", id: "d1", url: "/", note: "", drawing: { x: 0, y: 0, w: "1", h: 1, width: 800, note: "", elements: [] }, elements: [] },
    ];
    for (const b of bad) expect(liveMessage(ev({ vc: "live", type: "annotations", load: "a", items: [ok, b] }), frame, LIVE), JSON.stringify(b).slice(0, 60)).toEqual({ vc: "live", type: "annotations", load: "a", items: [ok] });
    // A note over the cap loses only that note, not the rest of the load.
    const long = { ...ok, id: "p2", note: "x".repeat(2001) };
    expect(liveMessage(ev({ vc: "live", type: "annotations", load: "a", items: [long, ok] }), frame, LIVE)).toEqual({ vc: "live", type: "annotations", load: "a", items: [ok] });
    expect(liveMessage(ev({ vc: "live", type: "annotations", load: "a", items: Array(51).fill(ok) }), frame, LIVE)).toBeNull();
    const extra = liveMessage(ev({ vc: "live", type: "annotations", load: "a", items: [{ ...ok, element: { ...el, styles: { color: "red", evil: { x: 1 } }, source: { file: "src/A.tsx", line: 3, via: "data-source", extra: 1 } }, sneaky: true }] }), frame, LIVE);
    expect(extra).toMatchObject({ items: [{ element: { styles: { color: "red" }, source: { file: "src/A.tsx", line: 3, via: "data-source" } } }] });
    expect((extra as { items: Record<string, unknown>[] }).items[0]!.sneaky).toBeUndefined();
  });
});
