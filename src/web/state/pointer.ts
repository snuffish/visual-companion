/** The pointer the page is used with: touch screens get the comfortable density and no key hints. */
export type Pointer = "coarse" | "fine";

const QUERY = "(pointer: coarse)";

/** `?pointer=coarse` or `?pointer=fine` forces one, so a browser without touch can be shot as a phone. Other values are ignored. */
export function pointerOverride(search: string): Pointer | null {
  const value = new URLSearchParams(search).get("pointer");
  return value === "coarse" || value === "fine" ? value : null;
}

/**
 * Sets `data-pointer` on the root element before the first render (so there is no flash of the fine
 * density), and keeps it in step with `(pointer: coarse)` unless the URL forces one. Returns the cleanup.
 */
export function initPointer(root: HTMLElement = document.documentElement, win: Window = window): () => void {
  const forced = pointerOverride(win.location.search);
  if (forced) {
    root.dataset.pointer = forced;
    return () => {};
  }
  if (typeof win.matchMedia !== "function") {
    root.dataset.pointer = "fine";
    return () => {};
  }
  const list = win.matchMedia(QUERY);
  const apply = () => {
    root.dataset.pointer = list.matches ? "coarse" : "fine";
  };
  apply();
  list.addEventListener("change", apply);
  return () => list.removeEventListener("change", apply);
}
