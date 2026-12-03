// @vitest-environment jsdom
import { detectPlatform } from "@tanstack/react-hotkeys";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../web/src/App";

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
  afterEach(cleanup);

  it("? opens the cheat sheet with every app shortcut, Escape closes it", () => {
    render(<App connect={false} />);
    pressQuestion();
    const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    for (const name of ["Focus the message box", "Scroll the chat to the top", "Narrow the chat", "Back to CLI"]) {
      expect(dialog.textContent).toContain(name);
    }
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

  it("records a new binding, rejects one in use and saves the rebinding", () => {
    render(<App connect={false} />);
    pressQuestion();
    const change = screen.getByRole("button", { name: "Change shortcut for Back to CLI" });

    // Mod+K belongs to "Focus the message box": rejected, still recording.
    fireEvent.click(change);
    expect(change.textContent).toBe("Press keys…");
    press("k", "KeyK", mod);
    press("Enter", "Enter");
    expect(screen.getByRole("status").textContent).toContain("Focus the message box");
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
});
