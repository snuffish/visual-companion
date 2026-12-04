// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../../src/web/App";
import { clampRail, RAIL_DEFAULT, RAIL_MIN } from "../../../src/web/panes/Splitter";

describe("chat rail splitter", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it("clamps the rail between its minimum and what leaves the pane 320 px", () => {
    expect(clampRail(100, 1200)).toBe(RAIL_MIN);
    expect(clampRail(500, 1200)).toBe(500);
    expect(clampRail(1100, 1200)).toBe(880);
  });

  it("arrow keys resize the rail, the width is remembered, double-click resets it", () => {
    render(<App connect={false} />);
    const handle = screen.getByRole("separator", { name: "Resize chat" });
    const body = handle.parentElement!;
    expect(body.style.getPropertyValue("--rail-w")).toBe(`${RAIL_DEFAULT}px`);

    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(handle.getAttribute("aria-valuenow")).toBe(String(RAIL_DEFAULT + 16));
    expect(body.style.getPropertyValue("--rail-w")).toBe(`${RAIL_DEFAULT + 16}px`);
    expect(localStorage.getItem("vc.railWidth")).toBe(String(RAIL_DEFAULT + 16));

    fireEvent.keyDown(handle, { key: "Home" });
    expect(handle.getAttribute("aria-valuenow")).toBe(String(RAIL_MIN));

    fireEvent.doubleClick(handle);
    expect(handle.getAttribute("aria-valuenow")).toBe(String(RAIL_DEFAULT));
  });

  it("starts from the saved width", () => {
    localStorage.setItem("vc.railWidth", "520");
    render(<App connect={false} />);
    expect(screen.getByRole("separator").getAttribute("aria-valuenow")).toBe("520");
  });
});
