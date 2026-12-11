// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppHotkeysRoot } from "../../../src/web/chrome/Hotkeys";
import { ScreenPane } from "../../../src/web/panes/ScreenPane";
import type { ScreenCard } from "../../../src/shared/protocol";
import "../setup-ui-sdk";

afterEach(cleanup);

const card: ScreenCard = { id: "s5", file: "chrome-desktop.html", index: 5, total: 5, url: "http://127.0.0.1:1/cap/c/s5/" };

const pane = (extra: Partial<Parameters<typeof ScreenPane>[0]> = {}) =>
  render(
    <AppHotkeysRoot>
      <ScreenPane screen={card} disabled={false} onSend={() => {}} onEvent={() => {}} {...extra} />
    </AppHotkeysRoot>,
  );

describe("the frame number on the stage", () => {
  it("counts topics like the steps, zero-padded, top-left of the stage", () => {
    const { container } = pane({ nav: { index: 3, total: 7 } });
    const no = container.querySelector(".frame-stage > .frame-cap > .frame-no");
    expect(no?.textContent).toBe("03 / 07");
    expect(container.querySelector(".steps-count")?.textContent).toBe("03 / 07");
    expect(screen.getByRole("button", { name: "Previous topic" })).toBeTruthy();
  });

  it("falls back to the screen's own index while previewing (no nav)", () => {
    const { container } = pane({ preview: { onExit: () => {}, exitLabel: "Back to the current screen" } });
    expect(container.querySelector(".frame-no")?.textContent).toBe("05 / 05");
  });
});
