// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMediaQuery } from "../../../src/web/state/useMediaQuery";
import { stubMatchMedia } from "../match-media";

const Q = "(max-width: 767px)";

describe("useMediaQuery", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("starts from the query's current answer", () => {
    stubMatchMedia([Q]);
    expect(renderHook(() => useMediaQuery(Q)).result.current).toBe(true);
    expect(renderHook(() => useMediaQuery("(min-width: 1px)")).result.current).toBe(false);
  });

  it("re-renders when the answer changes", () => {
    const mm = stubMatchMedia();
    const { result } = renderHook(() => useMediaQuery(Q));
    expect(result.current).toBe(false);
    act(() => mm.set(Q, true));
    expect(result.current).toBe(true);
    act(() => mm.set(Q, false));
    expect(result.current).toBe(false);
  });

  it("stops listening when unmounted", () => {
    const mm = stubMatchMedia();
    const { unmount } = renderHook(() => useMediaQuery(Q));
    expect(mm.listeners(Q)).toBe(1);
    unmount();
    expect(mm.listeners(Q)).toBe(0);
  });

  it("is false where there is no matchMedia", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(renderHook(() => useMediaQuery(Q)).result.current).toBe(false);
  });
});
