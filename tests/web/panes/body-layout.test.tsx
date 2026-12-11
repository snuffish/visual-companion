// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhoneTab } from "../../../src/web/chrome/PhoneBar";
import { BodyLayout } from "../../../src/web/panes/BodyLayout";
import { useRailSplit } from "../../../src/web/panes/Splitter";
import { PHONE_QUERY, useMediaQuery } from "../../../src/web/state/useMediaQuery";
import "../setup-ui-sdk";

/** A matchMedia that answers `(max-width: Npx)` from a window width the test sets, and fires `change`. */
function widthMedia(start: number) {
  let width = start;
  const lists: { query: string; max: number; listeners: Set<(e: MediaQueryListEvent) => void>; was: boolean }[] = [];
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => {
      const max = Number(/\(max-width:\s*(\d+)px\)/.exec(query)?.[1] ?? Infinity);
      const entry = { query, max, listeners: new Set<(e: MediaQueryListEvent) => void>(), was: width <= max };
      lists.push(entry);
      return {
        media: query,
        get matches() {
          return width <= max;
        },
        addEventListener: (_t: string, fn: (e: MediaQueryListEvent) => void) => entry.listeners.add(fn),
        removeEventListener: (_t: string, fn: (e: MediaQueryListEvent) => void) => entry.listeners.delete(fn),
      } as unknown as MediaQueryList;
    }),
  );
  return (w: number) =>
    act(() => {
      width = w;
      for (const l of lists) {
        const now = width <= l.max;
        if (now === l.was) continue;
        l.was = now;
        for (const fn of [...l.listeners]) fn({ matches: now, media: l.query } as MediaQueryListEvent);
      }
    });
}

/** What App does: the breakpoint from PHONE_QUERY, the tab kept above the layout. */
function Harness() {
  const phone = useMediaQuery(PHONE_QUERY);
  const [tab, setTab] = useState<PhoneTab>("chat");
  const split = useRailSplit();
  return (
    <>
      <button onClick={() => setTab(tab === "chat" ? "screen" : "chat")}>switch</button>
      <BodyLayout phone={phone} tab={tab} split={split} maximized={false} rail={<input aria-label="draft" />}>
        <Counter />
      </BodyLayout>
    </>
  );
}

function Counter() {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>picks {n}</button>;
}

const railPanel = () => document.querySelector(".rail-panel") as HTMLElement;
const panePanel = () => document.querySelector(".pane-panel") as HTMLElement;

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BodyLayout", () => {
  it("splits at 768px and wider, tabs at 767px and narrower", () => {
    const resize = widthMedia(768);
    render(<Harness />);
    expect(document.querySelector(".body")!.className).toBe("body");
    expect(railPanel().hidden).toBe(false);
    expect(panePanel().hidden).toBe(false);
    resize(767);
    expect(document.querySelector(".body")!.className).toBe("body phone");
    expect(railPanel().hidden).toBe(false);
    expect(panePanel().hidden).toBe(true);
  });

  it("shows only the selected tab's view on the phone", () => {
    widthMedia(375);
    render(<Harness />);
    expect(panePanel().hidden).toBe(true);
    fireEvent.click(screen.getByText("switch"));
    expect(railPanel().hidden).toBe(true);
    expect(panePanel().hidden).toBe(false);
  });

  it("keeps both views mounted, with their state, across a tab switch and resizes both ways", () => {
    const resize = widthMedia(1280);
    render(<Harness />);
    const draft = screen.getByLabelText("draft") as HTMLInputElement;
    fireEvent.change(draft, { target: { value: "half a thought" } });
    fireEvent.click(screen.getByText("picks 0"));
    resize(375);
    fireEvent.click(screen.getByText("switch"));
    resize(1280);
    resize(375);
    // The same nodes: nothing was unmounted on the way.
    expect(screen.getByLabelText("draft")).toBe(draft);
    expect(draft.value).toBe("half a thought");
    expect(screen.getByText("picks 1")).toBeTruthy();
    // The tab chosen on the phone is still chosen after the trip to the desktop.
    expect(panePanel().hidden).toBe(false);
    expect(railPanel().hidden).toBe(true);
  });
});
