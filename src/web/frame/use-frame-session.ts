import { useEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from "react";
import { screenMessage, screenOrigin, type FrameMsg } from "../../shared/frame-protocol";
import { FrameSession, type Carry, type DraftStore, type FrameSnapshot, type FrameTransport } from "../../shared/frame-session";

/** The screen frame's window as a transport: messages go to its origin, and only its own messages come back. */
export function windowTransport(frame: () => HTMLIFrameElement | null, url: () => string): FrameTransport {
  return {
    post: (m) => frame()?.contentWindow?.postMessage(m, screenOrigin(url())),
    listen: (handle) => {
      const onMessage = (e: MessageEvent) => {
        const m = screenMessage(e, frame()?.contentWindow, screenOrigin(url()));
        if (m) handle(m);
      };
      window.addEventListener("message", onMessage);
      return () => window.removeEventListener("message", onMessage);
    },
  };
}

export type UseFrameSession = {
  frame: RefObject<HTMLIFrameElement | null>;
  url: string;
  /** The store for the draft now in force; undefined keeps nothing (a preview, a sent screen). */
  drafts?: DraftStore | undefined;
  carry?: Carry | undefined;
  /** Messages the session does not own: events, keys, selections, the layout request. Read through a ref. */
  onOther?: (m: FrameMsg) => void;
};

/** One frame session for the pane's frame; `snap` is its state, and the pane re-renders when it changes. */
export function useFrameSession(o: UseFrameSession): { session: FrameSession; snap: FrameSnapshot } {
  const latest = useRef(o);
  latest.current = o;
  const session = useMemo(
    () =>
      new FrameSession({
        transport: windowTransport(() => latest.current.frame.current, () => latest.current.url),
        drafts: () => latest.current.drafts,
        carry: () => latest.current.carry,
      }),
    [],
  );
  // Listening again when the URL changes: a frame that navigates keeps its window on a new origin.
  useEffect(() => {
    session.start((m) => latest.current.onOther?.(m));
    return () => session.end();
  }, [session, o.url]);
  const snap = useSyncExternalStore(session.subscribe, session.snapshot);
  return { session, snap };
}
