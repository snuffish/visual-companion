// The live runtime: added by the live port (src/server/live/live-proxy.ts) as the last <head> script
// of every page of the user's app in the Live pane. It reports the page and passes keys up; it posts
// only to the parent and only `vc: "live"` messages. Its styles go in through a constructed sheet,
// which the app's CSP style-src does not govern.
import type { LiveMsg, LiveParentMsg } from "../shared/frame-protocol";

export type LivePost = (m: LiveMsg) => void;

export type LiveRuntime = {
  load: string;
  handle: (m: LiveParentMsg) => void;
};

/** Pretends nothing about the app's theme: `color-scheme` plus the common `dark` class and data-theme. */
export function setDark(doc: Document, dark: boolean): void {
  const html = doc.documentElement;
  html.classList.toggle("vc-theme-dark", dark);
  html.classList.toggle("dark", dark);
  if (dark) {
    html.style.setProperty("color-scheme", "dark");
    html.setAttribute("data-theme", "dark");
  } else {
    html.style.removeProperty("color-scheme");
    if (html.getAttribute("data-theme") === "dark") html.removeAttribute("data-theme");
  }
}

export function installLive(doc: Document, post: LivePost, load = Math.random().toString(36).slice(2, 12)): LiveRuntime {
  const win = doc.defaultView!;
  let lastUrl = "";
  const ready = () => {
    const url = win.location.href;
    if (url === lastUrl) return;
    lastUrl = url;
    post({ vc: "live", type: "ready", load, url, title: doc.title.slice(0, 500) });
  };

  // A single-page app changes the URL without a load: history calls and popstate tell the pane.
  for (const name of ["pushState", "replaceState"] as const) {
    const orig = win.history[name].bind(win.history);
    win.history[name] = ((...args: Parameters<History["pushState"]>) => {
      orig(...args);
      ready();
    }) as History["pushState"];
  }
  win.addEventListener("popstate", ready);
  win.addEventListener("hashchange", ready);

  doc.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (typing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.key === "Shift" || e.key === "Alt") return;
    post({ vc: "live", type: "key", key: e.key, code: e.code, shift: e.shiftKey, alt: e.altKey });
  });

  const handle = (m: LiveParentMsg) => {
    if (m.type === "view") setDark(doc, m.dark === true);
  };

  win.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== win.parent) return;
    const d = e.data as LiveParentMsg | null;
    if (d && typeof d === "object" && d.vc === "parent") handle(d);
  });

  ready();
  return { load, handle };
}

if (typeof window !== "undefined" && window.parent !== window && !(window as { __vcLive?: boolean }).__vcLive) {
  (window as { __vcLive?: boolean }).__vcLive = true;
  const start = () => installLive(document, (m) => window.parent.postMessage(m, "*"));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}
