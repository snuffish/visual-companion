// The live runtime: added by the live port (src/server/live/live-proxy.ts) as the last <head> script
// of every page of the user's app in the Live pane. It reports the page, passes keys up, and runs
// Comment (C), Draw (D) and Pick (P) over the app; each change posts every annotation of this load
// of the page, and the pane keeps the queue. It posts only to the parent and only `vc: "live"`
// messages. Its styles go in through a constructed sheet, which the app's CSP style-src does not govern.
import overlayCss from "./overlay.css?inline";
import {
  DRAW_TOOLS,
  LIVE_MATCH_MAX,
  LIVE_MAX_ANNOTATIONS,
  LIVE_NOTE_MAX,
  LIVE_URL_MAX,
  type DrawTool,
  type FrameMsg,
  type LiveAnnotation,
  type LiveElement,
  type LiveMode,
  type LiveMsg,
  type LiveParentMsg,
} from "../shared/frame-protocol";
import { installComments } from "./comments";
import { installDraw } from "./draw";
import type { RuntimeCtx } from "./dom";
import { describeElement } from "./live-element";
import { installRouting } from "./live-route";

export type LivePost = (m: LiveMsg) => void;

export type LiveRuntime = {
  load: string;
  handle: (m: LiveParentMsg) => void;
  annotations: () => LiveAnnotation[];
  mode: () => LiveMode | null;
};

/** On top of the app's own overlays; the pick outline and badges are the live runtime's own. */
const LIVE_CSS = `${overlayCss}
.vc-pin, .vc-outline, .vc-box, .vc-mark, .vc-comment, .vc-box-note, .vc-comments, .vc-pick, .vc-pick-hover { z-index: 2147483000 !important; }
/* The pane's queue lists the notes; the screen's floating index would cover the app. */
.vc-comments { display: none !important; }
body.vc-picking, body.vc-picking * { cursor: crosshair !important; }
.vc-pick, .vc-pick-hover { position: absolute; pointer-events: none; box-sizing: border-box; border-radius: 3px; }
.vc-pick-hover { border: 2px dashed #0a84ff; background: rgba(10, 132, 255, .06); }
.vc-pick { border: 2px solid #0a84ff; }
.vc-pick b { position: absolute; top: -10px; left: -10px; min-width: 20px; height: 20px; border-radius: 10px; background: #0a84ff; color: #fff; font: 700 11px/20px system-ui, sans-serif; text-align: center; box-shadow: 0 0 0 2px #fff; }
`;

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

function addStyles(doc: Document): void {
  const win = doc.defaultView as (Window & typeof globalThis) | null;
  try {
    const sheet = new (win?.CSSStyleSheet ?? CSSStyleSheet)();
    sheet.replaceSync(LIVE_CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  } catch {
    // No constructable sheets (an old engine, or jsdom): a style element, which a strict CSP may refuse.
    const style = doc.createElement("style");
    style.textContent = LIVE_CSS;
    (doc.head ?? doc.documentElement).appendChild(style);
  }
}

/** Is this one of the runtime's own elements (a pin, a note, the comment list)? */
const ours = (t: Element) => Boolean(t.closest(".vc-comment, .vc-comments, .vc-box-note, .vc-pin, .vc-pick"));

export function installLive(doc: Document, post: LivePost, load = Math.random().toString(36).slice(2, 12)): LiveRuntime {
  const win = doc.defaultView! as Window & typeof globalThis;
  const body = doc.body;
  addStyles(doc);
  // The pane drops a message with a longer URL or note, and with it every note of the batch.
  const pageUrl = () => win.location.href.slice(0, LIVE_URL_MAX);
  const cutNote = (note: string) => note.slice(0, LIVE_NOTE_MAX);
  let lastUrl = "";
  const ready = () => {
    const url = pageUrl();
    if (url === lastUrl) return;
    lastUrl = url;
    post({ vc: "live", type: "ready", load, url, title: doc.title.slice(0, 500) });
  };

  let mode: LiveMode | null = null;
  let tool: DrawTool = "box";
  const postMode = () => post({ vc: "live", type: "mode", mode, ...(mode === "draw" ? { tool } : {}) });

  // Comments and drawings are the screen runtime's own modules over the app's <body>; what they post
  // as screen messages becomes the live mode, the rest stays here.
  const list = doc.createElement("div");
  list.className = "vc-comments";
  body.appendChild(list);
  const relay = (m: FrameMsg) => {
    if (m.type === "draw-mode") {
      if (m.tool) tool = m.tool;
      if (!m.on && mode === "draw") mode = null;
      postMode();
    } else if (m.type === "comment-mode" && !m.on && mode === "comment") {
      mode = null;
      postMode();
    }
  };
  const ctx: RuntimeCtx = { doc, win, root: body, list, post: relay, report: () => report() };
  const comments = installComments(ctx);
  const draw = installDraw(ctx);

  /** An element a note is on, and how it was described the last time it was in the page. */
  type Seen = { el: Element; last?: LiveElement };
  /** The element as it is now, or once the app took it out (another route of a single-page app) as it last was. */
  const describe = (s: Seen): LiveElement => (s.el.isConnected || !s.last ? (s.last = describeElement(s.el, body)) : s.last);

  /** Picked elements, in pick order, each with its outline and the URL it was picked on. */
  const picks: (Seen & { box: HTMLElement; url: string })[] = [];
  const hover = doc.createElement("div");
  hover.className = "vc-pick-hover";
  hover.hidden = true;
  body.appendChild(hover);
  const place = (box: HTMLElement, el: Element) => {
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: `${r.left + win.scrollX - 2}px`, top: `${r.top + win.scrollY - 2}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px` });
  };
  const relayoutPicks = () => picks.forEach((p, i) => {
    place(p.box, p.el);
    p.box.firstElementChild!.textContent = String(i + 1);
  });
  win.addEventListener("resize", relayoutPicks);
  win.addEventListener("scroll", relayoutPicks, true);
  const pick = (el: Element, add: boolean) => {
    const at = picks.findIndex((p) => p.el === el);
    if (add && at >= 0) {
      picks.splice(at, 1)[0]!.box.remove();
    } else {
      if (!add) for (const p of picks.splice(0)) p.box.remove();
      if (picks.length < LIVE_MAX_ANNOTATIONS) {
        const box = doc.createElement("div");
        box.className = "vc-pick";
        box.appendChild(doc.createElement("b"));
        body.appendChild(box);
        picks.push({ el, box, url: pageUrl() });
      }
    }
    relayoutPicks();
    report();
  };

  /**
   * Where each comment and drawing was made, by its note card: the page URL then, and its elements.
   * The cards are in the order of the modules' lists (remove() relies on that too). Each note is first
   * seen in the report its creation sends, so a later route change of a single-page app keeps the
   * note's own URL and element instead of the current URL and a selector that may no longer match.
   */
  const madeOn = new WeakMap<Element, { url: string; els: Seen[] }>();
  const find = (sel: string) => {
    try {
      return body.querySelector(sel);
    } catch {
      return null;
    }
  };
  const seenAll = (selectors: string[]): Seen[] => selectors.flatMap((s) => {
    const el = find(s);
    return el ? [{ el }] : [];
  });
  const made = (card: Element | undefined, url: string, selectors: () => string[]) => {
    let m = card && madeOn.get(card);
    if (!m) {
      m = { url, els: seenAll(selectors()) };
      if (card) madeOn.set(card, m);
    }
    return m;
  };

  const annotations = (): LiveAnnotation[] => {
    const url = pageUrl();
    const out: LiveAnnotation[] = [];
    const commentCards = Array.from(doc.querySelectorAll(".vc-comment"));
    comments.state().forEach((c, i) => {
      const m = made(commentCards[i], url, () => [c.selector]);
      if (!m.els.length && m.url === url) m.els = seenAll([c.selector]);
      const seen = m.els[0];
      if (seen) out.push({ kind: "comment", id: `comment-${i + 1}`, url: m.url, note: cutNote(c.note), element: describe(seen) });
    });
    const drawCards = Array.from(doc.querySelectorAll(".vc-box-note"));
    draw.state().forEach((d, i) => {
      const m = made(drawCards[i], url, () => d.elements.slice(0, 4));
      // On the page it was drawn on, its elements follow the drawing (a mark grows stroke by stroke).
      if (m.url === url) m.els = seenAll(d.elements.slice(0, 4)).map((s) => m.els.find((o) => o.el === s.el) ?? s);
      const note = cutNote(d.note);
      out.push({ kind: "draw", id: `draw-${i + 1}`, url: m.url, note, drawing: { ...d, note }, elements: m.els.map(describe) });
    });
    picks.forEach((p, i) => out.push({ kind: "pick", id: `pick-${i + 1}`, url: p.url, note: "", element: describe(p) }));
    return out.slice(0, LIVE_MAX_ANNOTATIONS);
  };
  const report = () => post({ vc: "live", type: "annotations", load, items: annotations() });

  const setMode = (next: LiveMode | null, nextTool?: DrawTool) => {
    mode = next;
    comments.relayout();
    body.classList.toggle("vc-commenting", mode === "comment");
    body.classList.toggle("vc-picking", mode === "pick");
    if (mode !== "pick") hover.hidden = true;
    if (nextTool) tool = nextTool;
    draw.setActive(mode === "draw", mode === "draw" ? tool : undefined);
  };

  /** Drops one annotation of this load: the pane's × in its queue. */
  const remove = (id: string) => {
    const m = /^(comment|draw|pick)-(\d+)$/.exec(id);
    if (!m) return;
    const n = Number(m[2]) - 1;
    if (m[1] === "pick") {
      const p = picks.splice(n, 1)[0];
      p?.box.remove();
      relayoutPicks();
      report();
      return;
    }
    // The module's own × on that note does the removing, so its numbering stays right.
    const cards = Array.from(doc.querySelectorAll<HTMLElement>(m[1] === "comment" ? ".vc-comment" : ".vc-box-note"));
    cards[n]?.querySelector("button")?.click();
    report();
  };
  const clear = () => {
    for (const b of Array.from(doc.querySelectorAll<HTMLElement>(".vc-comment button, .vc-box-note button"))) b.click();
    for (const p of picks.splice(0)) p.box.remove();
    report();
  };

  // In Comment and Pick the app gets no clicks: a press there annotates, it does not use the app.
  const swallow = (e: Event) => {
    const t = e.target as Element | null;
    if ((mode !== "comment" && mode !== "pick") || !t || ours(t)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup", "dblclick", "submit"]) doc.addEventListener(type, swallow, true);
  doc.addEventListener(
    "click",
    (e) => {
      const t = e.target as Element | null;
      if (!t || ours(t)) return;
      if (mode === "draw") {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (mode !== "comment" && mode !== "pick") return;
      e.preventDefault();
      e.stopPropagation();
      if (t === doc.documentElement) return;
      if (mode === "comment") comments.add(t, (e as MouseEvent).clientX, (e as MouseEvent).clientY);
      else pick(t, (e as MouseEvent).shiftKey);
    },
    true,
  );
  doc.addEventListener(
    "mousemove",
    (e) => {
      const t = e.target as Element | null;
      if (mode !== "pick" || !t || ours(t) || t === doc.documentElement) return void (hover.hidden = true);
      hover.hidden = false;
      place(hover, t);
    },
    true,
  );

  doc.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (typing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.key === "Shift" || e.key === "Alt") return;
    const k = e.key.toLowerCase();
    const toggle = (m: LiveMode) => {
      setMode(mode === m ? null : m);
      postMode();
    };
    if (!e.altKey && k === "c") toggle("comment");
    else if (!e.altKey && k === "d") toggle("draw");
    else if (!e.altKey && k === "p") toggle("pick");
    else if (e.key === "Escape" && mode) {
      setMode(null);
      postMode();
    } else if (mode === "draw" && !e.altKey && /^[bwa]$/.test(k)) {
      tool = ({ b: "box", w: "pen", a: "arrow" } as const)[k as "b" | "w" | "a"];
      setMode("draw", tool);
      postMode();
    } else if (mode === "draw" && !e.altKey && k === "z") draw.undoPart();
    else if (mode === "draw" && e.key === "Enter" && draw.hasOpenMark()) draw.closeMark();
    else {
      post({ vc: "live", type: "key", key: e.key, code: e.code, shift: e.shiftKey, alt: e.altKey });
      return;
    }
    e.preventDefault();
  });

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

  const handle = (m: LiveParentMsg) => {
    if (m.type === "view") setDark(doc, m.dark === true);
    else if (m.type === "live-mode") {
      const next = m.mode === null || m.mode === "comment" || m.mode === "draw" || m.mode === "pick" ? m.mode : null;
      setMode(next, (DRAW_TOOLS as readonly unknown[]).includes(m.tool) ? m.tool : undefined);
      postMode();
    } else if (m.type === "live-remove" && typeof m.id === "string") remove(m.id);
    else if (m.type === "live-clear") clear();
    else if (m.type === "live-match") match(m);
  };

  /** D7: which rows' selectors the picked element sits in. A selector that does not parse is skipped. */
  const match = (m: Extract<LiveParentMsg, { type: "live-match" }>) => {
    if (typeof m.pick !== "string" || typeof m.selector !== "string" || !Array.isArray(m.rows)) return;
    let el: Element | null = null;
    try {
      el = doc.querySelector(m.selector);
    } catch {
      el = null;
    }
    const hits: string[] = [];
    for (const r of m.rows.slice(0, LIVE_MATCH_MAX)) {
      if (!el || typeof r?.key !== "string" || typeof r.selector !== "string") continue;
      try {
        if (el.closest(r.selector)) hits.push(r.key);
      } catch {
        // a bad selector from a record: skipped
      }
    }
    post({ vc: "live", type: "match", pick: m.pick.slice(0, 100), hits });
  };

  win.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== win.parent) return;
    const d = e.data as LiveParentMsg | null;
    if (d && typeof d === "object" && d.vc === "parent") handle(d);
  });

  ready();
  report();
  return { load, handle, annotations, mode: () => mode };
}

if (typeof window !== "undefined" && window.parent !== window && !(window as { __vcLive?: boolean }).__vcLive) {
  (window as { __vcLive?: boolean }).__vcLive = true;
  // Now, while this script runs and before the app's own: calls to its other local servers go through
  // the live port (data-app-origin, set by the live port, is the app's real origin).
  const appOrigin = (document.currentScript as HTMLScriptElement | null)?.dataset.appOrigin;
  if (appOrigin) installRouting(window, appOrigin);
  const start = () => installLive(document, (m) => window.parent.postMessage(m, "*"));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}
