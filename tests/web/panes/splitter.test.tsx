// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../../src/web/App";
import "../setup-ui-sdk";
import { clampRail, RAIL_DEFAULT, RAIL_MIN, savedRailWidth } from "../../../src/web/panes/Splitter";

describe("chat rail splitter", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it("clamps the rail between its minimum and what leaves the pane 320 px", () => {
    expect(clampRail(100, 1200)).toBe(RAIL_MIN);
    expect(clampRail(500, 1200)).toBe(500);
    expect(clampRail(1100, 1200)).toBe(880);
  });

  it("the divider is a named vertical separator that controls the chat rail", () => {
    const { container } = render(<App connect={false} />);
    const handle = screen.getByRole("separator", { name: "Resize chat" });
    expect(handle.getAttribute("aria-orientation")).toBe("vertical");
    expect(container.querySelector(".rail-panel")?.id).toBe("chat-rail");
    // Not collapsible: Enter must not hide the chat.
    expect(container.querySelector("[data-collapsed]")).toBeNull();
  });

  it("reads the width as px: the default, or what was saved", () => {
    expect(savedRailWidth()).toBe(RAIL_DEFAULT);
    localStorage.setItem("vc.railWidth", "520");
    expect(savedRailWidth()).toBe(520);
  });
});
