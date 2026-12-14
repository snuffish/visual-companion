// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScreenCard } from "../../../src/shared/protocol";
import type { ScreenState } from "../../../src/shared/frame-protocol";
import { AppHotkeysRoot } from "../../../src/web/chrome/Hotkeys";
import { ScreenPane } from "../../../src/web/panes/ScreenPane";
import { clearScreenDraft, loadScreenDraft, screenDraftKey } from "../../../src/web/state/screen-draft";

afterEach(cleanup);
beforeEach(() => sessionStorage.clear());

const card: ScreenCard = { id: "s1", file: "layout.html", index: 1, total: 1, url: "http://127.0.0.1:5001/cap/c/s1" };
const KEY = screenDraftKey("t1", "layout.html");
const EMPTY: ScreenState = { choices: [], fields: {}, ranks: {}, sliders: {}, comments: [] };
const PICKED: ScreenState = { ...EMPTY, choices: ["b"], comments: [{ selector: "#hdr", note: "taller" }] };

function mount(props: Partial<Parameters<typeof ScreenPane>[0]> = {}) {
  const { container } = render(<ScreenPane screen={card} disabled={false} onSend={() => {}} onEvent={() => {}} draftKey={KEY} {...props} />, { wrapper: AppHotkeysRoot });
  const win = container.querySelector("iframe")!.contentWindow!;
  const toParent = vi.spyOn(win, "postMessage").mockImplementation(() => {});
  /** The frame reports its state, as the runtime does on load and after every change. */
  const report = (state: ScreenState) =>
    act(() => window.dispatchEvent(new MessageEvent("message", { source: win, origin: "http://127.0.0.1:5001", data: { vc: "screen", type: "state", state, summary: "" } })));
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

  it("a stored draft missing its required parts reads with them filled in, and restores without throwing", () => {
    sessionStorage.setItem(KEY, JSON.stringify({ state: { choices: ["b"], comments: [{ selector: "#a", note: "x" }, { note: 5 }] }, note: "n" }));
    expect(loadScreenDraft(KEY)).toEqual({ state: { ...EMPTY, choices: ["b"], comments: [{ selector: "#a", note: "x" }] }, note: "n" });
    sessionStorage.setItem(KEY, JSON.stringify({ state: { choices: ["b"] }, note: "" }));
    const { report, toParent } = mount({ screen: { ...card, carry: { from: "layout.html", state: PICKED } } });
    report(EMPTY);
    expect(toParent).toHaveBeenCalledWith({ vc: "parent", type: "restore", state: { ...EMPTY, choices: ["b"] }, from: "layout.html" }, "http://127.0.0.1:5001");
  });
});

describe("a new version starts from the earlier one's answer", () => {
  const carried: ScreenCard = { ...card, id: "s2", file: "layout-v2.html", replaces: "layout.html", carry: { from: "layout.html", state: PICKED } };
  const KEY2 = screenDraftKey("t1", "layout-v2.html");

  it("the frame's first report gets the carried picks, marked carried, and the header says from where", () => {
    const { report, toParent } = mount({ screen: carried, draftKey: KEY2 });
    report(EMPTY);
    expect(toParent).toHaveBeenCalledWith({ vc: "parent", type: "restore", state: PICKED, from: "layout.html", carried: true }, "http://127.0.0.1:5001");
    expect(screen.getByText("↳ from layout.html")).toBeTruthy();
    expect(loadScreenDraft(KEY2)).toBeNull();
  });

  it("a saved draft wins over the carry after a reload", () => {
    const draft: ScreenState = { ...EMPTY, comments: [{ selector: "#hdr", note: "taller", carried: true }, { selector: "#x", note: "new" }] };
    sessionStorage.setItem(KEY2, JSON.stringify({ state: draft, note: "" }));
    const { report, toParent } = mount({ screen: carried, draftKey: KEY2 });
    report(EMPTY);
    expect(toParent).toHaveBeenCalledWith({ vc: "parent", type: "restore", state: draft, from: "layout.html" }, "http://127.0.0.1:5001");
    expect(toParent.mock.calls.filter(([m]) => (m as { type: string }).type === "restore")).toHaveLength(1);
  });
});

