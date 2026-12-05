// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { settle } from "@ui-sdk/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hexColor, splitLength, TokensPanel } from "../../../src/web/panes/TokensPanel";
import "../setup-ui-sdk";

afterEach(cleanup);

const T = (name: string, kind: "color" | "length" | "font" | "text", value: string, initial = value) => ({ name, kind, value, initial });

/** The Tokens button, clicked: the panel is a popover, closed until then. */
function open(tokens: ReturnType<typeof T>[], onSet = vi.fn()) {
  render(<TokensPanel tokens={tokens} onSet={onSet} />);
  fireEvent.click(screen.getByRole("button", { name: /^Tokens/ }));
  return onSet;
}

describe("web/panes/TokensPanel.tsx", () => {
  it("reads colours and lengths for the inputs", () => {
    expect(hexColor("#ABC")).toBe("#aabbcc");
    expect(hexColor("#2b6cb0")).toBe("#2b6cb0");
    expect(hexColor("rgb(0,0,0)")).toBeNull();
    expect(splitLength("12px")).toEqual([12, "px"]);
    expect(splitLength("1.5rem")).toEqual([1.5, "rem"]);
    expect(splitLength("calc(1px + 2px)")).toBeNull();
  });

  it("gives each kind its input and sends the new value", () => {
    const onSet = open([T("--accent", "color", "#2b6cb0"), T("--radius", "length", "6px"), T("--font", "font", "Inter"), T("--shade", "color", "rgb(0,0,0)")]);
    const getByLabelText = screen.getByLabelText;
    fireEvent.input(getByLabelText("--accent value"), { target: { value: "#22aa66" } });
    expect(onSet).toHaveBeenLastCalledWith("--accent", "#22aa66");
    fireEvent.change(getByLabelText("--radius value"), { target: { value: "10" } });
    expect(onSet).toHaveBeenLastCalledWith("--radius", "10px");
    fireEvent.change(getByLabelText("--radius unit"), { target: { value: "rem" } });
    expect(onSet).toHaveBeenLastCalledWith("--radius", "6rem");
    fireEvent.change(getByLabelText("--font value"), { target: { value: "Georgia, serif" } });
    expect(onSet).toHaveBeenLastCalledWith("--font", "Georgia, serif");
    // A colour a picker cannot show is edited as text.
    const shade = getByLabelText("--shade value") as HTMLInputElement;
    expect(shade.type).toBe("text");
    fireEvent.blur(shade, { target: { value: "rgb(1,2,3)" } });
    expect(onSet).toHaveBeenLastCalledWith("--shade", "rgb(1,2,3)");
  });

  it("marks changed tokens and resets one or all", () => {
    const onSet = open([T("--accent", "color", "#22aa66", "#2b6cb0"), T("--gap", "length", "12px")]);
    expect(screen.getByText(/1 changed/)).toBeTruthy();
    fireEvent.click(screen.getByTitle("Back to #2b6cb0"));
    expect(onSet).toHaveBeenLastCalledWith("--accent", null);
    onSet.mockClear();
    fireEvent.click(screen.getByText("Reset all"));
    expect(onSet.mock.calls).toEqual([["--accent", null]]);
  });

  it("the button names how many changed and opens a named dialog it controls", async () => {
    const user = userEvent.setup();
    render(<TokensPanel tokens={[T("--accent", "color", "#22aa66", "#2b6cb0"), T("--gap", "length", "12px")]} onSet={() => {}} />);
    const trigger = screen.getByRole("button", { name: "Tokens, 1 changed" });
    expect(trigger.textContent).toBe("◆ Tokens · 1");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await user.click(trigger);
    await act(settle);
    const dialog = screen.getByRole("dialog", { name: "Design tokens" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-controls")).toBe(dialog.id);
  });

  // Lane B check: the old panel had no Escape handler. Focus and outside clicks are in tests/e2e/panes-lane.e2e.ts.
  it("Escape closes it, and so does the × button", async () => {
    const user = userEvent.setup();
    render(<TokensPanel tokens={[T("--gap", "length", "12px")]} onSet={() => {}} />);
    const trigger = screen.getByRole("button", { name: "Tokens" });
    await user.click(trigger);
    await act(settle);
    expect(screen.getByRole("dialog", { name: "Design tokens" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await act(settle);
    expect(screen.queryByRole("dialog", { name: "Design tokens" })).toBeNull();
    await user.click(trigger);
    await act(settle);
    await user.click(screen.getByRole("button", { name: "Close tokens" }));
    await act(settle);
    expect(screen.queryByRole("dialog", { name: "Design tokens" })).toBeNull();
  });
});
