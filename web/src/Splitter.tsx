import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

export const RAIL_DEFAULT = 380;
export const RAIL_MIN = 260;
const PANE_MIN = 320;
const STEP = 16;
const STORE_KEY = "vc.railWidth";

/** Keep the chat rail between its minimum and the width that leaves the pane its minimum. */
export function clampRail(width: number, total: number): number {
  return Math.round(Math.max(RAIL_MIN, Math.min(width, total - PANE_MIN)));
}

/** The chat rail's width, remembered across reloads. */
export function useRailWidth(): [number, (w: number) => void] {
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(STORE_KEY));
      return saved > 0 ? saved : RAIL_DEFAULT;
    } catch {
      return RAIL_DEFAULT;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, String(width));
    } catch {
      // Storage blocked: the width lasts for this page only.
    }
  }, [width]);
  return [width, setWidth];
}

/** Drag handle between the chat rail and the pane. Arrow keys, Home and End move it; double-click resets it. */
export function Splitter(props: { width: number; onChange: (w: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const total = () => ref.current?.parentElement?.clientWidth || window.innerWidth;
  const set = (w: number) => props.onChange(clampRail(w, total()));

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture?.(e.pointerId);
    const startX = e.clientX;
    const startWidth = props.width;
    document.body.classList.add("resizing");
    const move = (ev: PointerEvent) => set(startWidth + ev.clientX - startX);
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      document.body.classList.remove("resizing");
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? STEP * 4 : STEP;
    const next =
      e.key === "ArrowLeft" ? props.width - step
      : e.key === "ArrowRight" ? props.width + step
      : e.key === "Home" ? RAIL_MIN
      : e.key === "End" ? Infinity
      : null;
    if (next === null) return;
    e.preventDefault();
    set(next);
  };

  return (
    <div
      ref={ref}
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat"
      aria-valuenow={props.width}
      aria-valuemin={RAIL_MIN}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => set(RAIL_DEFAULT)}
    />
  );
}
