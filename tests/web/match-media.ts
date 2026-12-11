import { vi } from "vitest";

/**
 * A `window.matchMedia` stub. `set` decides which queries match (by exact string) and fires `change` on
 * the lists whose answer changed. Tests call `vi.unstubAllGlobals()` (or `restore`) themselves.
 */
export function stubMatchMedia(matching: Iterable<string> = []) {
  const on = new Set(matching);
  const lists = new Map<string, { list: MediaQueryList; listeners: Set<(e: MediaQueryListEvent) => void> }>();
  const make = (query: string) => {
    const listeners = new Set<(e: MediaQueryListEvent) => void>();
    const list = {
      media: query,
      get matches() {
        return on.has(query);
      },
      onchange: null,
      addEventListener: (_type: string, fn: (e: MediaQueryListEvent) => void) => listeners.add(fn),
      removeEventListener: (_type: string, fn: (e: MediaQueryListEvent) => void) => listeners.delete(fn),
      addListener: (fn: (e: MediaQueryListEvent) => void) => listeners.add(fn),
      removeListener: (fn: (e: MediaQueryListEvent) => void) => listeners.delete(fn),
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
    return { list, listeners };
  };
  const matchMedia = vi.fn((query: string) => {
    let entry = lists.get(query);
    if (!entry) lists.set(query, (entry = make(query)));
    return entry.list;
  });
  vi.stubGlobal("matchMedia", matchMedia);
  return {
    matchMedia,
    /** Makes `query` match or not, and tells its listeners. */
    set(query: string, matches: boolean) {
      if (on.has(query) === matches) return;
      if (matches) on.add(query);
      else on.delete(query);
      const entry = lists.get(query);
      for (const fn of [...(entry?.listeners ?? [])]) fn({ matches, media: query } as MediaQueryListEvent);
    },
    /** How many listeners `query` has now. */
    listeners: (query: string) => lists.get(query)?.listeners.size ?? 0,
  };
}
