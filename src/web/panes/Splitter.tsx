import { createResizableController, Resizable, ResizableHandle, ResizablePanel, type ResizableController } from "@ui-sdk/react/resizable";
import { useEffect, useRef, useState, type ReactNode } from "react";

export const RAIL_DEFAULT = 380;
export const RAIL_MIN = 260;
const PANE_MIN = 320;
const STORE_KEY = "vc.railWidth";
const RAIL_ID = "chat-rail";

/** Keep the chat rail between its minimum and the width that leaves the pane its minimum. */
export function clampRail(width: number, total: number): number {
  return Math.round(Math.max(RAIL_MIN, Math.min(width, total - PANE_MIN)));
}

/** The width the user left the chat rail at (in px), or the default. */
export function savedRailWidth(): number {
  try {
    const saved = Number(localStorage.getItem(STORE_KEY));
    return saved > 0 ? saved : RAIL_DEFAULT;
  } catch {
    return RAIL_DEFAULT;
  }
}

function saveRailWidth(px: number): void {
  try {
    localStorage.setItem(STORE_KEY, String(Math.round(px)));
  } catch {
    // Storage blocked: the width lasts for this page only.
  }
}

/** The controller that moves the divider from outside (the layout hotkeys), and the group's element. */
export function useRailSplit() {
  const [controller] = useState<ResizableController>(createResizableController);
  const group = useRef<HTMLDivElement>(null);
  return {
    controller,
    group,
    /** Moves the divider by `delta` px, from where it is now. */
    nudge(delta: number) {
      const total = group.current?.clientWidth || window.innerWidth;
      const now = ((controller.getLayout()[0] ?? 0) / 100) * total;
      controller.resize(RAIL_ID, `${clampRail(now + delta, total)}px`);
    },
  };
}

/** Marks the page while the divider is dragged, so the screen frame does not swallow the pointer. */
function DragFlag({ dragging }: { dragging: boolean }) {
  useEffect(() => {
    document.body.classList.toggle("resizing", dragging);
    return () => document.body.classList.remove("resizing");
  }, [dragging]);
  return null;
}

/**
 * The chat rail beside the pane, with a draggable divider between them. Arrow keys, Home and End move the
 * divider; double-click resets the rail to its default. The width is remembered in px.
 */
export function RailSplit({
  split,
  rail,
  children,
  className,
  railHidden,
  paneHidden,
}: {
  split: ReturnType<typeof useRailSplit>;
  rail: ReactNode;
  children: ReactNode;
  className?: string;
  /** Out of view but still mounted (the phone's other tab). */
  railHidden?: boolean;
  paneHidden?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  // Read once: the saved width is the starting size, after that the group owns it.
  const [initial] = useState(() => clampRail(savedRailWidth(), window.innerWidth));
  return (
    <Resizable
      ref={split.group}
      className={className ? `split ${className}` : "split"}
      controller={split.controller}
      step={1}
      largeStep={5}
      onLayoutCommit={() => {
        if (panel.current?.offsetWidth) saveRailWidth(panel.current.offsetWidth);
      }}
    >
      <ResizablePanel ref={panel} id={RAIL_ID} className="rail-panel" hidden={railHidden} defaultSize={`${initial}px`} minSize={`${RAIL_MIN}px`}>
        {rail}
      </ResizablePanel>
      <ResizableHandle
        className="splitter"
        aria-label="Resize chat"
        title="Drag to resize · double-click to reset"
        onDoubleClick={() => {
          split.controller.resize(RAIL_ID, `${RAIL_DEFAULT}px`);
          saveRailWidth(RAIL_DEFAULT);
        }}
      >
        {(state) => <DragFlag dragging={state.dragging} />}
      </ResizableHandle>
      <ResizablePanel className="pane-panel" hidden={paneHidden} minSize={`${PANE_MIN}px`}>
        {children}
      </ResizablePanel>
    </Resizable>
  );
}
