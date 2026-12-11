// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PhoneBar } from "../../../src/web/chrome/PhoneBar";
import "../setup-ui-sdk";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const bar = (extra: Partial<Parameters<typeof PhoneBar>[0]> = {}) => {
  const handlers = { onTab: vi.fn(), onExport: vi.fn(), onHistory: vi.fn(), onBack: vi.fn() };
  render(
    <PhoneBar
      tab="chat"
      screenAt={{ index: 3, total: 7 }}
      contextPercent={38}
      connected
      stopped={false}
      full
      badge={{ text: "Subscription", tone: "ok" }}
      contract="✓4 ○1"
      model="Opus 5.5 · high"
      usage="38% · 5h 22% · $1.84"
      returnTo="desktop"
      {...handlers}
      {...extra}
    />,
  );
  return handlers;
};

const openMenu = () => {
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  return screen.getByRole("menu");
};

describe("PhoneBar", () => {
  it("shows the Chat and Screen tabs, with the screen's place, and the context %", () => {
    const { onTab } = bar();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Chat", "Screen03/07, 3 of 7"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("38%")).toBeTruthy();
    fireEvent.click(tabs[1]!);
    expect(onTab).toHaveBeenCalledWith("screen");
  });

  it("drops the index while no screen is in place (previewing or none yet)", () => {
    bar({ screenAt: undefined });
    expect(screen.getAllByRole("tab")[1]!.textContent).toBe("Screen");
  });

  it("hides the tabs and the % until the session is up, but keeps ⋯", () => {
    bar({ full: false });
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.queryByText("38%")).toBeNull();
    expect(screen.getByRole("button", { name: "More" })).toBeTruthy();
  });

  it("lists status, contract, model and usage, then Alerts and the bar's actions, in the ⋯ menu", () => {
    bar();
    const menu = openMenu();
    for (const text of ["Subscription", "✓4 ○1", "Opus 5.5 · high", "38% · 5h 22% · $1.84"]) expect(within(menu).getByText(text)).toBeTruthy();
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["⇩ Export", "☰ History", "⟲ Back to Claude app"]);
    // One Alerts control: the checkbox row, named Alerts, with its state in words.
    const alerts = within(menu).getAllByRole("menuitemcheckbox", { name: "Alerts" });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.textContent).toBe("Alertsoff");
    expect(screen.getAllByText("Alerts")).toHaveLength(1);
  });

  it.each([
    ["⇩ Export", "onExport"],
    ["☰ History", "onHistory"],
    ["⟲ Back to Claude app", "onBack"],
  ] as const)("runs %s from the menu", (name, handler) => {
    const handlers = bar();
    const menu = openMenu();
    fireEvent.click(within(menu).getByRole("menuitem", { name }));
    expect(handlers[handler]).toHaveBeenCalledOnce();
  });

  it("closes on Escape", () => {
    bar();
    const menu = openMenu();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("turns alerts on from the menu and keeps the menu open", () => {
    bar();
    const menu = openMenu();
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Alerts" }));
    expect(within(screen.getByRole("menu")).getByRole("menuitemcheckbox", { name: "Alerts" }).textContent).toBe("Alertson");
  });
});
