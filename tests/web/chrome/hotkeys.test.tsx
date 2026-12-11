// @vitest-environment jsdom
import { detectPlatform } from "@tanstack/react-hotkeys";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../src/web/App";
import { useKeyLabel } from "../../../src/web/chrome/Hotkeys";
import "../setup-ui-sdk";

const mac = detectPlatform() === "mac";
/** Mod is Cmd on macOS and Ctrl elsewhere. */
const mod = mac ? { metaKey: true } : { ctrlKey: true };

const press = (key: string, code: string, init: KeyboardEventInit = {}) => {
  fireEvent.keyDown(document.body, { key, code, ...init });
  fireEvent.keyUp(document.body, { key, code, ...init });
};
const pressQuestion = () => press("?", "Slash", { shiftKey: true });

describe("keyboard shortcuts", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("? opens the cheat sheet with every app shortcut, Escape closes it", () => {
    render(<App connect={false} />);
    pressQuestion();
    const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    for (const name of ["Focus the message box", "Scroll the chat to the top", "Narrow the chat", "Back to CLI"]) {
      expect(dialog.textContent).toContain(name);
    }
    // The pane's own keys are listed too, fixed (not rebindable).
    const pane = within(dialog).getByRole("heading", { name: "Pane" }).closest("section")!;
    expect(Array.from(pane.querySelectorAll("tr")).map((tr) => tr.querySelector(".shortcut-name")!.textContent)).toEqual([
      "Show or hide the Live pane",
      "Open the inbox list (two or more screens waiting)",
      "Accept the recommendation and send (when the screen offers it)",
      "Grow the screen strip into the sheet, or back",
      "Go to a screen by name or number",
    ]);
    expect(pane.querySelectorAll("button")).toHaveLength(0);
    press("Escape", "Escape");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
  });

  it("the Back to CLI dialog suspends the page's shortcuts while it is open", () => {
    render(<App connect={false} />);
    press("E", "KeyE", { ...mod, shiftKey: true });
    expect(screen.getByText("Stop here and continue in the terminal?")).toBeTruthy();

    // Exclusive scope: the page's ? does nothing; the dialog's Escape stays.
    pressQuestion();
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
    press("Escape", "Escape");
    expect(screen.queryByText("Stop here and continue in the terminal?")).toBeNull();

    // Back on the page, ? works again.
    pressQuestion();
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
  });

  it("F maximizes the screen by hiding the chat, F or Escape restores", async () => {
    // A started session: while Claude Code starts, the connecting overlay holds the view keys.
    let push: (m: unknown) => void = () => {};
    const ws = vi.fn(function (this: Record<string, unknown>) {
      this.readyState = 1;
      this.send = () => {};
      this.close = () => {};
      push = (m) => (this.onmessage as (e: { data: string }) => void)({ data: JSON.stringify(m) });
    });
    vi.stubGlobal("WebSocket", Object.assign(ws, { OPEN: 1 }));
    const { container } = render(<App />);
    const body = container.querySelector(".body")!;
    press("f", "KeyF");
    expect(body.classList.contains("max")).toBe(false);
    await act(async () =>
      push({ type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t1", messages: [], cards: [], openScreens: [], busy: false, handover: null, stopped: false }),
    );
    expect(body.classList.contains("max")).toBe(false);
    press("f", "KeyF");
    expect(body.classList.contains("max")).toBe(true);
    press("f", "KeyF");
    expect(body.classList.contains("max")).toBe(false);

    press("f", "KeyF");
    press("Escape", "Escape");
    expect(body.classList.contains("max")).toBe(false);
  });

  it("Esc Esc leaves a text field; one Esc keeps it focused", () => {
    const { container } = render(<App connect={false} />);
    const field = document.createElement("textarea");
    container.append(field);
    field.focus();
    const esc = () => {
      fireEvent.keyDown(field, { key: "Escape", code: "Escape" });
      fireEvent.keyUp(field, { key: "Escape", code: "Escape" });
    };
    esc();
    expect(document.activeElement).toBe(field);
    esc();
    expect(document.activeElement).not.toBe(field);
  });

  it("Escape while recording cancels the recording and the sheet stays open", () => {
    render(<App connect={false} />);
    pressQuestion();
    const change = screen.getByRole("button", { name: "Change shortcut for Back to CLI" });
    fireEvent.click(change);
    expect(change.textContent).toBe("Press keys…");
    press("Escape", "Escape");
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
    expect(change.textContent).not.toBe("Press keys…");
    // Nothing is recording now: the next Escape closes the sheet.
    press("Escape", "Escape");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
  });

  it("records a new binding, rejects one in use and saves the rebinding", () => {
    render(<App connect={false} />);
    pressQuestion();
    const change = screen.getByRole("button", { name: "Change shortcut for Back to CLI" });

    // Mod+K belongs to "Focus the message box": rejected, still recording.
    fireEvent.click(change);
    expect(change.textContent).toBe("Press keys…");
    press("k", "KeyK", mod);
    press("Enter", "Enter");
    expect(screen.getAllByRole("status").map((s) => s.textContent).join("\n")).toContain("Focus the message box");
    expect(localStorage.getItem("vc.hotkeys")).toBeNull();

    // Backspace drops the rejected step; Mod+Shift+L is free.
    press("Backspace", "Backspace");
    press("L", "KeyL", { ...mod, shiftKey: true });
    press("Enter", "Enter");
    expect(JSON.parse(localStorage.getItem("vc.hotkeys")!)).toEqual({ "app.back": "Mod+Shift+L" });
    expect(screen.getByRole("button", { name: "Reset" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(JSON.parse(localStorage.getItem("vc.hotkeys")!)).toEqual({});
  });

  it("key chips pack the keys with symbols: Ctrl⇧E, Alt←, ⇧R, G G", () => {
    function Labels() {
      const label = useKeyLabel();
      return <span data-testid="labels">{[label("Mod+Shift+E"), label("Alt+ArrowLeft"), label("Shift+R"), label(["G", "G"])].join("|")}</span>;
    }
    render(<Labels />);
    const expected = mac ? "⇧⌘E|⌥←|⇧R|G G" : "Ctrl⇧E|Alt←|⇧R|G G";
    expect(screen.getByTestId("labels").textContent).toBe(expected);
  });
});
