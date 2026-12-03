// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScreenCard } from "../../server/protocol";
import type { ScreenState } from "../../web/src/frame-protocol";
import { ScreenPane } from "../../web/src/ScreenPane";
import { clearScreenDraft, loadScreenDraft, screenDraftKey } from "../../web/src/screen-draft";

afterEach(cleanup);
beforeEach(() => sessionStorage.clear());

const card: ScreenCard = { id: "s1", file: "layout.html", index: 1, total: 1, url: "http://127.0.0.1:5001/cap/c/s1" };
const KEY = screenDraftKey("t1", "layout.html");
const EMPTY: ScreenState = { choices: [], fields: {}, ranks: {}, sliders: {}, comments: [] };
const PICKED: ScreenState = { ...EMPTY, choices: ["b"], comments: [{ selector: "#hdr", note: "taller" }] };

function mount(props: Partial<Parameters<typeof ScreenPane>[0]> = {}) {
  const { container } = render(<ScreenPane screen={card} disabled={false} onSend={() => {}} onEvent={() => {}} draftKey={KEY} {...props} />);
  const win = container.querySelector("iframe")!.contentWindow!;
  const toParent = vi.spyOn(win, "postMessage").mockImplementation(() => {});
  /** The frame reports its state, as the runtime does on load and after every change. */
  const report = (state: ScreenState) =>
    act(() => window.dispatchEvent(new MessageEvent("message", { source: win, data: { vc: "screen", type: "state", state, summary: "" } })));
  return { report, toParent };
}

describe("screen picks survive a reload", () => {
  it("saves each state the frame reports, and the note", () => {
    const { report } = mount();
    report(EMPTY);
    report(PICKED);
    expect(loadScreenDraft(KEY)).toEqual({ state: PICKED, note: "" });
    fireEvent.change(screen.getByLabelText("Message for the whole screen"), { target: { value: "ship it" } });
    expect(loadScreenDraft(KEY)).toEqual({ state: PICKED, note: "ship it" });
  });

  it("after a reload, the frame's first report gets the saved picks back, and the note returns", () => {
    const first = mount();
    first.report(EMPTY);
    first.report(PICKED);
    fireEvent.change(screen.getByLabelText("Message for the whole screen"), { target: { value: "ship it" } });
    cleanup();

    const again = mount();
    again.report(EMPTY);
    expect(again.toParent).toHaveBeenCalledWith({ vc: "parent", type: "restore", state: PICKED }, "http://127.0.0.1:5001");
    expect((screen.getByLabelText("Message for the whole screen") as HTMLInputElement).value).toBe("ship it");
    // The empty first report did not overwrite what was saved.
    expect(loadScreenDraft(KEY)?.state).toEqual(PICKED);
    again.report(PICKED);
    expect(again.toParent.mock.calls.filter(([m]) => (m as { type: string }).type === "restore")).toHaveLength(1);
  });

  it("previews, sent screens and screens without a key save nothing", () => {
    for (const props of [{ preview: { onExit: () => {}, exitLabel: "Back" } }, { sent: { busy: false } }, { draftKey: undefined }]) {
      const { report } = mount(props);
      report(PICKED);
      expect(loadScreenDraft(KEY)).toBeNull();
      cleanup();
    }
  });

  it("clearScreenDraft removes it; junk in storage reads as nothing", () => {
    sessionStorage.setItem(KEY, JSON.stringify({ state: PICKED, note: "x" }));
    clearScreenDraft(KEY);
    expect(loadScreenDraft(KEY)).toBeNull();
    sessionStorage.setItem(KEY, "{not json");
    expect(loadScreenDraft(KEY)).toBeNull();
  });
});
