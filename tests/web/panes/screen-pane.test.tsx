// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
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

describe("the topic count in the pane toolbar", () => {
  it("counts topics, zero-padded, at the left of the toolbar", () => {
    const { container } = pane({ nav: { index: 3, total: 7 } });
    expect(container.querySelector(".pane-toolbar > .steps .steps-count")?.textContent).toBe("03 / 07");
    expect(screen.getByRole("button", { name: "Previous topic" })).toBeTruthy();
  });

  it("falls back to the screen's own index while previewing (no nav)", () => {
    const { container } = pane({ preview: { onExit: () => {}, exitLabel: "Back to the current screen" } });
    expect(container.querySelector(".pane-toolbar")?.textContent).toContain("screen 5 of 5");
  });
});

describe("the desktop pane: toolbar, stage and inspector", () => {
  const local: ScreenCard = { ...card, url: "/cap/c/s5/" };
  const fromFrame = (container: HTMLElement, data: Record<string, unknown>) => {
    const frame = container.querySelector("iframe")!;
    act(() => void window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, origin: location.origin, data: { vc: "screen", ...data } })));
  };

  it("holds the send controls in the floating inspector; Send waits while offline, with the picks kept", () => {
    const { container, rerender } = pane({ screen: local, nav: { index: 5, total: 5 } });
    expect(container.querySelector(".stage-wrap > .inspector .send")?.textContent).toContain("Send to Claude");
    expect(container.querySelector(".inspector .insp-title")?.textContent).toBe("This screen");
    expect(container.querySelector(".inspector")?.textContent).not.toContain("Send waits");
    rerender(
      <AppHotkeysRoot>
        <ScreenPane screen={local} disabled={false} offline onSend={() => {}} onEvent={() => {}} nav={{ index: 5, total: 5 }} />
      </AppHotkeysRoot>,
    );
    expect(container.querySelector(".inspector")?.textContent).toContain("Send waits for the connection; your picks are kept.");
    expect((container.querySelector(".inspector .send") as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the screen's own heading as the title, the file name after it, and falls back to the file name", () => {
    const { container } = pane({ screen: local, nav: { index: 5, total: 5 } });
    expect(container.querySelector(".pane-title")?.textContent).toBe("chrome-desktop.html");
    fromFrame(container, { type: "title", title: "Transcript styles · round 7" });
    expect(container.querySelector(".pane-title")?.textContent).toBe("Transcript styles · round 7");
    expect(container.querySelector(".pane-file")?.textContent).toBe("chrome-desktop.html");
  });

  it("a pinch from the frame steps the zoom; the view pill floats over the stage", () => {
    const { container } = pane({ screen: local, nav: { index: 5, total: 5 } });
    expect(container.querySelector(".stage-wrap > .view-pill")).not.toBeNull();
    fromFrame(container, { type: "zoom", dir: 1 });
    expect(screen.getByRole("button", { name: /Reset zoom \(now 110%\)/ })).toBeTruthy();
    expect(container.querySelector(".frame-stage.zoomed")).not.toBeNull();
  });
});
