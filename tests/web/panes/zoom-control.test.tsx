// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Toolbar } from "@ui-sdk/react/toolbar";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ViewWidths, ZoomControl, ZOOMS } from "../../../src/web/panes/ZoomControl";
import "../setup-ui-sdk";

afterEach(cleanup);

const bar = (zoom: number, onZoom = vi.fn()) =>
  render(
    <Toolbar aria-label="View">
      <ZoomControl zoom={zoom} onZoom={onZoom} />
    </Toolbar>,
  );

describe("web/panes/ZoomControl.tsx", () => {
  it("the reset button says what it does and what the zoom is now, not just 90%", () => {
    bar(0.9);
    const reset = screen.getByRole("button", { name: "Reset zoom (now 90%)" });
    expect(reset.textContent).toBe("90%");
    expect(screen.queryByRole("button", { name: "90%" })).toBeNull();
  });

  it("steps through ZOOMS and resets to 100%", () => {
    const onZoom = vi.fn();
    bar(1, onZoom);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(onZoom).toHaveBeenLastCalledWith(1.1);
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(onZoom).toHaveBeenLastCalledWith(0.9);
    cleanup();
    bar(1.5, onZoom);
    fireEvent.click(screen.getByRole("button", { name: "Reset zoom (now 150%)" }));
    expect(onZoom).toHaveBeenLastCalledWith(1);
  });

  it("zoom out stops at the smallest step and zoom in at the largest", () => {
    bar(ZOOMS[0]);
    expect((screen.getByRole("button", { name: "Zoom out" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    bar(ZOOMS[ZOOMS.length - 1]);
    expect((screen.getByRole("button", { name: "Zoom in" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("ViewWidths", () => {
  it("is one radio group of Fit, 360, 768 and 1280 that reports the picked width", () => {
    const onWidth = vi.fn();
    render(<ViewWidths width={null} onWidth={onWidth} what="screen" />);
    const group = screen.getByRole("radiogroup", { name: "Viewport width" });
    expect(Array.from(group.querySelectorAll("[role=radio]")).map((r) => r.textContent)).toEqual(["Fit", "360", "768", "1280"]);
    expect(screen.getByRole("radio", { name: "Fit" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "768" }));
    expect(onWidth).toHaveBeenLastCalledWith(768);
  });
});
