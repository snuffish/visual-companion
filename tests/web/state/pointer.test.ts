// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { initPointer, pointerOverride } from "../../../src/web/state/pointer";
import { stubMatchMedia } from "../match-media";

const COARSE = "(pointer: coarse)";

/** A window whose location carries `search`, with the stubbed matchMedia. */
const win = (search = "") => ({ location: { search }, matchMedia: window.matchMedia }) as unknown as Window;

describe("data-pointer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.pointer;
  });

  it("follows (pointer: coarse), and keeps following it", () => {
    const mm = stubMatchMedia([COARSE]);
    const root = document.documentElement;
    const stop = initPointer(root, win());
    expect(root.dataset.pointer).toBe("coarse");
    mm.set(COARSE, false);
    expect(root.dataset.pointer).toBe("fine");
    stop();
    expect(mm.listeners(COARSE)).toBe(0);
  });

  it("?pointer=coarse forces the touch density on a fine pointer", () => {
    const mm = stubMatchMedia();
    const root = document.documentElement;
    initPointer(root, win("?state=phone&pointer=coarse"));
    expect(root.dataset.pointer).toBe("coarse");
    // Forced: the media query no longer moves it.
    mm.set(COARSE, false);
    expect(root.dataset.pointer).toBe("coarse");
  });

  it("ignores any other ?pointer value", () => {
    expect(pointerOverride("?pointer=touch")).toBeNull();
    expect(pointerOverride("?pointer=fine")).toBe("fine");
    stubMatchMedia();
    const root = document.documentElement;
    initPointer(root, win("?pointer=COARSE"));
    expect(root.dataset.pointer).toBe("fine");
  });

  it("is fine without matchMedia", () => {
    const root = document.documentElement;
    initPointer(root, { location: { search: "" } } as unknown as Window);
    expect(root.dataset.pointer).toBe("fine");
  });
});
