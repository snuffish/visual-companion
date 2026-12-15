// Runs inside the screen frame (served from the screen port, cross-origin to the app; CSP: no network).
// It reports screen state to the parent with postMessage and nothing else.
import "./frame.css";
import "./overlay.css";
import { DOUBLE_ESC_MS, DRAW_TOOLS, exclusiveModes, type DrawTool, type FrameMode, type ParentMsg, type ScreenState } from "../shared/frame-protocol";
import { MAX_DRAWINGS, MAX_MARK_PARTS, MAX_STROKE_POINTS } from "../shared/limits";
import { namedChoices, summaryParts } from "../shared/result-fields";
import { installComments } from "./comments";
import { isRecord, selectorFor, type Post, type RuntimeCtx } from "./dom";
import { arrowHead, elementsIn, installDraw, simplify } from "./draw";
import { installCombined, type CombinedHandle } from "./combined";
import { askedLayout, installColumns } from "./columns";
import { installEdits } from "./edits";
import { installView } from "./view";
import { installInputs } from "./inputs";
import { installQuote } from "./quote";

export { MAX_DRAWINGS, MAX_MARK_PARTS, MAX_STROKE_POINTS, arrowHead, elementsIn, selectorFor, simplify };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Footer line next to Send, per the Build contract: "Picked: Toolbar · 1 comment" or "Rank set · 2 sliders · 2 comments".
 * Fields are left out (contract rows "Footer summary"); `label` turns a choice value into the option's title.
 */
export function summarize(s: ScreenState, rankTouched: boolean, label: (choice: string) => string = (c) => c): string {
  const parts: string[] = [];
  if (s.choices.length) parts.push(`Picked: ${s.choices.map(label).join(", ")}`);
  parts.push(...summaryParts(s, "pick", label));
  if (rankTouched) parts.push("Rank set");
  const sliders = Object.keys(s.sliders).length;
  if (sliders) parts.push(plural(sliders, "slider"));
  if (s.comments.length) parts.push(plural(s.comments.length, "comment"));
  parts.push(...summaryParts(s, "end", label));
  return parts.length ? parts.join(" · ") : "Nothing picked yet";
}

/** An option's title: its heading, else its text without the letter badge, else the value. */
export function choiceTitle(el: Element | null, value: string): string {
  if (!el) return value;
  const heading = el.querySelector("h1, h2, h3, h4, .card-body > :first-child");
  const text = heading ? (heading.cloneNode(true) as Element) : (el.cloneNode(true) as Element);
  text.querySelectorAll(".letter, .recommended, .vc-combine-bar, [data-vc-combined]").forEach((n) => n.remove());
  const t = (text.textContent ?? "").replace(/\s+/g, " ").trim();
  return t ? (t.length > 40 ? t.slice(0, 39) + "…" : t) : value;
}

export type Runtime = {
  state: () => ScreenState;
  setCommentMode: (on: boolean) => void;
  commentMode: () => boolean;
  setDrawMode: (on: boolean) => void;
  drawMode: () => boolean;
  setEditMode: (on: boolean) => void;
  editMode: () => boolean;
  handle: (m: ParentMsg) => void;
  /** Puts saved picks back: choices, fields, rank order, sliders and comments. */
  apply: (s: unknown, opts?: { from?: string; carried?: boolean }) => void;
};

/**
 * Pinch and pan: Ctrl+wheel (a trackpad pinch) asks the pane for a zoom step; the frame itself never zooms. Space
 * held with a drag scrolls the frame's own page first, since at the pane's fit width the frame keeps the stage's
 * size and its overflow scrolls inside it, and asks the pane to scroll the stage by what is left (a fixed width
 * that zoom makes larger than the stage).
 */
function installPanZoom(doc: Document, win: Window, post: Post): void {
  let last = 0;
  doc.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const now = Date.now();
      if (now - last < 120 || e.deltaY === 0) return;
      last = now;
      post({ vc: "screen", type: "zoom", dir: e.deltaY < 0 ? 1 : -1 });
    },
    { passive: false },
  );
  let space = false;
  /** Screen coordinates are the pane's pixels, client coordinates the frame's: they differ by the pane's zoom. */
  let from: { x: number; y: number; cx: number; cy: number } | null = null;
  /** The part of a stage move (screen pixels) the frame's own scroll did not take. */
  const rest = (screen: number, want: number, got: number) => (want ? Math.round(screen * (1 - got / want)) : screen);
  // Space belongs to a focused control (a button, a checkbox, a field); only a bare page pans.
  const typing = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    return Boolean(el?.matches) && (el!.isContentEditable || el!.matches("input, textarea, select, button, a, summary, [tabindex], [role=button]"));
  };
  doc.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || typing(e.target)) return;
    space = true;
    e.preventDefault();
  });
  doc.addEventListener("keyup", (e) => {
    if (e.code !== "Space") return;
    space = false;
    from = null;
  });
  win.addEventListener("blur", () => {
    space = false;
    from = null;
  });
  doc.addEventListener(
    "mousedown",
    (e) => {
      if (!space) return;
      e.preventDefault();
      e.stopPropagation();
      from = { x: e.screenX, y: e.screenY, cx: e.clientX, cy: e.clientY };
    },
    true,
  );
  doc.addEventListener("mousemove", (e) => {
    if (!from) return;
    if (e.buttons === 0) return void (from = null);
    const cx = from.cx - e.clientX;
    const cy = from.cy - e.clientY;
    const x0 = win.scrollX;
    const y0 = win.scrollY;
    if (cx || cy) win.scrollBy(cx, cy);
    const dx = rest(from.x - e.screenX, cx, win.scrollX - x0);
    const dy = rest(from.y - e.screenY, cy, win.scrollY - y0);
    from = { x: e.screenX, y: e.screenY, cx: e.clientX, cy: e.clientY };
    if (dx || dy) post({ vc: "screen", type: "pan", dx, dy });
  });
  doc.addEventListener("mouseup", () => void (from = null));
}

export function install(doc: Document, post: Post): Runtime {
  const win = doc.defaultView!;
  const root = doc.getElementById("vc-screen") ?? doc.body;
  // The screen as Claude wrote it, before any runtime code decorates it: the combined view copies parts from it.
  const pristine = root.cloneNode(true) as HTMLElement;
  let commenting = false;

  const title = (value: string) =>
    choiceTitle(Array.from(root.querySelectorAll<HTMLElement>("[data-choice]")).find((el) => el.dataset.choice === value) ?? null, value);

  const list = doc.createElement("div");
  list.className = "vc-comments";
  doc.body.appendChild(list);

  // Set once every input is installed; a report before that has no combined view to refresh.
  let combined: CombinedHandle | undefined;
  /** The host set the theme (a `vc mcp` card), not the user: the answer keeps it, the footer leaves it out. */
  let hostTheme = false;
  const footer = (s: ScreenState) => {
    const { theme: _theme, ...rest } = s;
    return summarize(hostTheme ? rest : s, inputs.rankTouched(), title);
  };
  const report = () => {
    const picked = inputs.choices();
    combined?.refresh(picked, inputs.mix(picked));
    comments.relayout();
    const s = state();
    post({ vc: "screen", type: "state", state: s, summary: footer(s) });
  };

  const ctx: RuntimeCtx = { doc, win, root, list, post, report };
  const inputs = installInputs(ctx);
  const comments = installComments(ctx);
  const draw = installDraw(ctx);
  installQuote(ctx);
  const edits = installEdits(ctx);
  const view = installView(ctx);
  const columns = installColumns(doc, () => comments.relayout());
  combined =installCombined(ctx, pristine, title);

  const state = (): ScreenState => {
    const picked = inputs.choices();
    const rec = inputs.recommended();
    const m = inputs.mix(picked);
    const notes = comments.state();
    const sc = inputs.scores();
    const shapes = draw.state();
    const changed = edits.state();
    const tokens = view.changed();
    const viewport = view.viewport();
    const theme = view.theme();
    const confidence = rec.length ? inputs.confidence() : undefined;
    const extra = {
      ...(m ? { mix: m } : {}),
      ...(shapes.length ? { drawings: shapes } : {}),
      ...(sc ? { scores: sc } : {}),
      ...(combined?.seen() ? { mixSeen: true as const } : {}),
      ...(changed.length ? { edits: changed } : {}),
      ...(tokens ? { tokens } : {}),
      ...(viewport ? { viewport } : {}),
      ...(theme ? { theme } : {}),
      ...(confidence ? { confidence } : {}),
    };
    const named = [...picked, ...rec, ...notes.flatMap((n) => (n.choice ? [n.choice] : [])), ...namedChoices(extra)];
    return {
      choices: picked,
      fields: inputs.fields(),
      ranks: inputs.ranks(),
      sliders: inputs.sliders(),
      comments: notes,
      // Titles of every option the result names, so the decision log reads as words, not values.
      labels: Object.fromEntries([...new Set(named)].map((v) => [v, title(v)])),
      recommended: rec,
      ...extra,
    };
  };

  const postEditMode = () => post({ vc: "screen", type: "edit-mode", on: edits.active(), available: edits.count() > 0 });
  /** Each mode's way of turning itself off, so the pane hears of it as it expects. */
  const leave: Record<FrameMode, () => void> = {
    comment: () => {
      if (!commenting) return;
      setCommentMode(false);
      post({ vc: "screen", type: "comment-mode", on: false });
    },
    draw: () => {
      if (!draw.active()) return;
      setDrawMode(false);
      draw.postMode();
    },
    edit: () => {
      if (!edits.active()) return;
      edits.setActive(false);
      postEditMode();
    },
  };
  /** One mode at a time (`exclusiveModes`): turning one on turns the others off, and the pane hears of it. */
  const leaveOthers = (mode: FrameMode) => exclusiveModes(mode).forEach((m) => leave[m]());

  const setCommentMode = (on: boolean) => {
    commenting = on;
    doc.body.classList.toggle("vc-commenting", on);
    if (on) leaveOthers("comment");
  };

  const setDrawMode = (on: boolean, nextTool?: DrawTool) => {
    draw.setActive(on, nextTool);
    if (on) leaveOthers("draw");
  };

  const setEditMode = (on: boolean) => {
    edits.setActive(on);
    if (edits.active()) leaveOthers("edit");
  };

  doc.addEventListener(
    "click",
    (e) => {
      const target = e.target as Element | null;
      if (!target || list.contains(target) || target.closest(".vc-comment")) return;
      if (combined?.handleClick(target, e) || inputs.handlePriorityClick(target, e)) return;
      if (draw.active()) {
        // A drag in draw mode makes a box; its click must not also pick an option.
        if (!target.closest(".vc-box-note")) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      // Edit mode: clicks place the caret (on mousedown) and pick, press or follow nothing.
      if (edits.active()) {
        e.preventDefault();
        return;
      }
      if (commenting) {
        if (!root.contains(target)) return;
        e.preventDefault();
        e.stopPropagation();
        comments.add(target, (e as MouseEvent).clientX, (e as MouseEvent).clientY);
        return;
      }
      inputs.handleChoiceClick(target);
    },
    true,
  );

  /** When Escape was last pressed in a field, for Esc Esc. */
  let lastFieldEsc = -Infinity;
  doc.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (typing && e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      // In Edit mode the focused field is the text being edited: one Esc ends Edit mode, as it does unfocused.
      if (edits.active() && t.isContentEditable) {
        lastFieldEsc = -Infinity;
        t.blur();
        setEditMode(false);
        postEditMode();
        return;
      }
      // Esc Esc leaves the field, as in the app.
      if (e.timeStamp - lastFieldEsc <= DOUBLE_ESC_MS) {
        lastFieldEsc = -Infinity;
        t.blur();
      } else lastFieldEsc = e.timeStamp;
      return;
    }
    if (typing) lastFieldEsc = -Infinity;
    if (typing || e.defaultPrevented || e.ctrlKey || e.metaKey) return;
    if (!e.altKey && (e.key === "c" || e.key === "C")) {
      setCommentMode(!commenting);
      post({ vc: "screen", type: "comment-mode", on: commenting });
    } else if (!e.altKey && (e.key === "e" || e.key === "E") && edits.count() > 0) {
      setEditMode(!edits.active());
      postEditMode();
    } else if (e.key === "Escape" && edits.active()) {
      setEditMode(false);
      postEditMode();
    } else if (!e.altKey && (e.key === "d" || e.key === "D")) {
      setDrawMode(!draw.active());
      draw.postMode();
    } else if (e.key === "Escape" && draw.active()) {
      setDrawMode(false);
      draw.postMode();
    } else if (draw.active() && !e.altKey && /^[bwa]$/i.test(e.key)) {
      draw.setTool(({ b: "box", w: "pen", a: "arrow" } as const)[e.key.toLowerCase() as "b" | "w" | "a"]);
      draw.postMode();
    } else if (draw.active() && !e.altKey && /^z$/i.test(e.key)) {
      draw.undoPart();
    } else if (draw.active() && e.key === "Enter" && draw.hasOpenMark()) {
      draw.closeMark();
    } else if (e.key !== "Shift" && e.key !== "Alt") {
      // Keystrokes stay in the focused frame; pass this one up so the app's view hotkeys (F, Alt+[) work here too.
      post({ vc: "screen", type: "key", key: e.key, code: e.code, shift: e.shiftKey, alt: e.altKey });
    }
  });

  root.addEventListener("input", report);
  root.addEventListener("change", report);

  const apply = (raw: unknown, opts: { from?: string; carried?: boolean } = {}) => {
    if (!isRecord(raw)) return;
    inputs.apply(raw);
    edits.apply(raw);
    view.apply(raw);
    combined?.setOn(raw.mixSeen === true);
    draw.apply(raw);
    comments.apply(raw, opts);
    report();
  };

  /** Accept recommended needs a recommendation, and nothing the user must set themselves (Rec 4: choices only). */
  const acceptable = () => inputs.recommended().length > 0 && !root.querySelector("[required], [data-rank], input[type=range]");

  const handle = (m: ParentMsg) => {
    if (m.type === "accept-recommended") {
      if (!acceptable()) return;
      inputs.apply({ choices: inputs.recommended() });
      report();
      const s: ScreenState = { ...state(), acceptedDefault: true };
      post({ vc: "screen", type: "collected", state: s, summary: footer(s) });
    } else if (m.type === "collect") {
      const s = state();
      const html = s.mixSeen ? (combined?.html() ?? null) : null;
      post({ vc: "screen", type: "collected", state: s, summary: footer(s), ...(html !== null ? { combined: html } : {}) });
    } else if (m.type === "comment-mode") setCommentMode(Boolean(m.on));
    else if (m.type === "draw-mode") setDrawMode(Boolean(m.on), (DRAW_TOOLS as readonly unknown[]).includes(m.tool) ? m.tool : undefined);
    else if (m.type === "edit-mode") {
      setEditMode(Boolean(m.on));
      postEditMode();
    } else if (m.type === "set-token") {
      if (typeof m.name === "string" && (m.value === null || typeof m.value === "string")) view.setToken(m.name, m.value);
    } else if (m.type === "view") {
      // Before setView, whose report builds the footer.
      hostTheme = m.host === true;
      columns.set(m.layout === "columns" || m.layout === "scaled" ? m.layout : null);
      view.setView(typeof m.width === "number" ? m.width : null, m.dark === true);
    }
    else if (m.type === "restore") apply(m.state, { from: typeof m.from === "string" ? m.from : undefined, carried: m.carried === true });
  };

  win.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== win.parent) return;
    const d = e.data as ParentMsg | null;
    if (d && typeof d === "object" && d.vc === "parent") handle(d);
  });

  report();
  postEditMode();
  post({ vc: "screen", type: "accept", available: acceptable() });
  const heading = root.querySelector("h1, h2")?.textContent?.replace(/\s+/g, " ").trim();
  if (heading) post({ vc: "screen", type: "title", title: heading.slice(0, 120) });
  installPanZoom(doc, win, post);
  const asked = askedLayout(root);
  if (asked) post({ vc: "screen", type: "layout", layout: asked });
  return { state, setCommentMode, commentMode: () => commenting, setDrawMode, drawMode: () => draw.active(), setEditMode, editMode: () => edits.active(), handle, apply };
}

if (typeof window !== "undefined" && window.parent !== window) {
  const start = () => install(document, (m) => window.parent.postMessage(m, "*"));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}
