import { useCallback, useSyncExternalStore } from "react";

const list = (query: string): MediaQueryList | null => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query) : null);

/** Whether `query` matches now, re-rendering when it changes; false where there is no `matchMedia`. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const l = list(query);
      if (!l) return () => {};
      l.addEventListener("change", onChange);
      return () => l.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => list(query)?.matches ?? false,
    () => false,
  );
}

/** Below 768px the chat and the screen are tabs instead of a split. */
export const PHONE_QUERY = "(max-width: 767px)";
