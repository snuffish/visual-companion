// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { hexColor, splitLength, TokensPanel } from "../../../src/web/panes/TokensPanel";

const T = (name: string, kind: "color" | "length" | "font" | "text", value: string, initial = value) => ({ name, kind, value, initial });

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
    const onSet = vi.fn();
    const { getByLabelText } = render(
      <TokensPanel tokens={[T("--accent", "color", "#2b6cb0"), T("--radius", "length", "6px"), T("--font", "font", "Inter"), T("--shade", "color", "rgb(0,0,0)")]} onSet={onSet} onClose={() => {}} />,
    );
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
    const onSet = vi.fn();
    const { getByText, getByTitle } = render(<TokensPanel tokens={[T("--accent", "color", "#22aa66", "#2b6cb0"), T("--gap", "length", "12px")]} onSet={onSet} onClose={() => {}} />);
    expect(getByText(/1 changed/)).toBeTruthy();
    fireEvent.click(getByTitle("Back to #2b6cb0"));
    expect(onSet).toHaveBeenLastCalledWith("--accent", null);
    onSet.mockClear();
    fireEvent.click(getByText("Reset all"));
    expect(onSet.mock.calls).toEqual([["--accent", null]]);
  });
});
