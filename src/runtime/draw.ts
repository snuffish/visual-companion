import { DRAW_TOOLS, type DrawArrow, type DrawPoint, type DrawTool, type Drawing } from "../shared/frame-protocol";
import { MAX_DRAW_SIZE, MAX_DRAWINGS, MAX_MARK_PARTS, MAX_STROKE_POINTS, MAX_VALUE } from "../shared/limits";
import { autoGrow, enterLeaves, isRecord, selectorFor, type RuntimeCtx } from "./dom";

/** Smaller drags are taken as clicks, not boxes. */
const MIN_BOX = 8;
/** Most element selectors reported per box. */
const MAX_BOX_ELEMENTS = 5;
/** Most element selectors reported per mark. */
const MAX_MARK_ELEMENTS = 10;
/** Shorter arrows are taken as clicks. */
const MIN_ARROW = 12;
/** Ramer–Douglas–Peucker tolerance for pen strokes, in px. */
const SIMPLIFY_PX = 1.5;
/** Room between a mark's strokes and its outline box, so a flat line still has a height. */
const MARK_PAD = 4;
/** Length of each of the two lines of an arrowhead, in px. */
const ARROW_HEAD = 10;

const SVG = "http://www.w3.org/2000/svg";

/** A stroke with points closer than `tolerance` to the line between their neighbours dropped (Ramer–Douglas–Peucker). */
export function simplify(points: DrawPoint[], tolerance = SIMPLIFY_PX): DrawPoint[] {
  if (points.length < 3) return points.slice();
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a]!;
    const [bx, by] = points[b]!;
    const len = Math.hypot(bx - ax, by - ay);
    let far = -1;
    let best = tolerance;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i]!;
      const d = len ? Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len : Math.hypot(px - ax, py - ay);
      if (d > best) {
        best = d;
        far = i;
      }
    }
    if (far < 0) continue;
    keep[far] = true;
    stack.push([a, far], [far, b]);
  }
  return points.filter((_, i) => keep[i]);
}

/** At most `max` points, evenly picked, keeping the first and the last. */
function thin(points: DrawPoint[], max: number): DrawPoint[] {
  if (points.length <= max) return points;
  return Array.from({ length: max }, (_, i) => points[Math.round((i * (points.length - 1)) / (max - 1))]!);
}

/** The two short lines of an arrowhead at `to`, pointing away from `from`. */
export function arrowHead(from: DrawPoint, to: DrawPoint): [DrawPoint, DrawPoint] {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const end = (side: number): DrawPoint => {
    const t = angle + Math.PI + (side * Math.PI) / 6;
    return [to[0] + ARROW_HEAD * Math.cos(t), to[1] + ARROW_HEAD * Math.sin(t)];
  };
  return [end(-1), end(1)];
}

/**
 * The elements a box covers: the outermost ones wholly inside it (at most five, largest first), or
 * else the smallest element that holds the whole box. Runtime-added (vc-) elements are left out.
 */
export function elementsIn(root: Element, box: { x: number; y: number; w: number; h: number }, scroll: { x: number; y: number }): Element[] {
  const rectOf = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + scroll.x, y: r.top + scroll.y, w: r.width, h: r.height };
  };
  const inside = (r: { x: number; y: number; w: number; h: number }) => r.w > 0 && r.h > 0 && r.x >= box.x && r.y >= box.y && r.x + r.w <= box.x + box.w && r.y + r.h <= box.y + box.h;
  const ours = (el: Element) => Array.from(el.classList).some((c) => c.startsWith("vc-"));
  const found: { el: Element; area: number }[] = [];
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (ours(child)) continue;
      const r = rectOf(child);
      if (inside(r)) found.push({ el: child, area: r.w * r.h });
      else walk(child);
    }
  };
  walk(root);
  if (found.length) return found.sort((a, b) => b.area - a.area).slice(0, MAX_BOX_ELEMENTS).map((f) => f.el);
  let holder: Element = root;
  for (;;) {
    const next = Array.from(holder.children).find((c) => {
      if (ours(c)) return false;
      const r = rectOf(c);
      return r.x <= box.x && r.y <= box.y && r.x + r.w >= box.x + box.w && r.y + r.h >= box.y + box.h;
    });
    if (!next) return [holder];
    holder = next;
  }
}

/** `frame`: the box's div, or the mark's SVG. A mark stays open for more strokes until `closed`. */
type Item = Drawing & { frame: Element; card: HTMLElement; num: HTMLElement; closed: boolean; parts: ("stroke" | "arrow")[] };

export type DrawHandle = {
  state: () => Drawing[];
  active: () => boolean;
  setActive: (on: boolean, nextTool?: DrawTool) => void;
  setTool: (t: DrawTool) => void;
  postMode: () => void;
  undoPart: () => void;
  hasOpenMark: () => boolean;
  closeMark: () => void;
  apply: (raw: Record<string, unknown>) => void;
};

export function installDraw(ctx: RuntimeCtx): DrawHandle {
  const { doc, win, root, post, report } = ctx;
  const drawings: Item[] = [];
  let drawing = false;
  let tool: DrawTool = "box";

  /** The mark new strokes and arrows join: the newest one, while its note is empty and it was not closed. */
  const openMark = (): Item | undefined => {
    const last = drawings.at(-1);
    return last?.kind === "mark" && !last.closed && !last.note ? last : undefined;
  };
  const closeMark = () => {
    const m = openMark();
    if (m) m.closed = true;
  };
  const showTool = () => {
    for (const t of DRAW_TOOLS) doc.body.classList.toggle(`vc-tool-${t}`, drawing && tool === t);
  };
  const setTool = (t: DrawTool) => {
    if (t === "box") closeMark();
    tool = t;
    showTool();
  };
  const setActive = (on: boolean, nextTool?: DrawTool) => {
    drawing = on;
    doc.body.classList.toggle("vc-drawing", on);
    if (!on) closeMark();
    if (nextTool) setTool(nextTool);
    else showTool();
  };
  const postMode = () => post({ vc: "screen", type: "draw-mode", on: drawing, tool });
  const numberItems = () => drawings.forEach((d, i) => (d.num.textContent = `${d.kind === "mark" ? "〰" : "▭"}${i + 1}`));

  const noteCard = (note: string, placeholder: string, d: () => Item) => {
    const card = doc.createElement("div");
    card.className = "vc-box-note";
    const num = doc.createElement("b");
    const text = doc.createElement("textarea");
    text.rows = 1;
    text.placeholder = placeholder;
    // The server refuses a longer note; stop the typing here instead of failing Send.
    text.maxLength = MAX_VALUE;
    text.value = note.slice(0, MAX_VALUE);
    const growNote = autoGrow(text);
    enterLeaves(text);
    // Enter finishes a mark's note: the next stroke starts a new mark.
    text.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) d().closed = true;
    });
    const del = doc.createElement("button");
    del.type = "button";
    del.title = "Remove drawing";
    del.textContent = "×";
    card.append(num, text, del);
    text.addEventListener("input", () => {
      const item = d();
      item.note = text.value;
      if (text.value) item.closed = true;
      report();
    });
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      removeItem(d());
      report();
    });
    return { card, num, text, growNote };
  };

  const removeItem = (d: Item) => {
    const i = drawings.indexOf(d);
    if (i >= 0) drawings.splice(i, 1);
    d.frame.remove();
    d.card.remove();
    numberItems();
  };

  const addBox = (shape: Omit<Drawing, "elements" | "width"> & { width?: number }, restoring = false) => {
    if (drawings.length >= MAX_DRAWINGS) return;
    closeMark();
    const frame = doc.createElement("div");
    frame.className = "vc-box";
    Object.assign(frame.style, { left: `${shape.x}px`, top: `${shape.y}px`, width: `${shape.w}px`, height: `${shape.h}px` });
    let d!: Item;
    const { card, num, text, growNote } = noteCard(shape.note, "What about this area?", () => d);
    Object.assign(card.style, { left: `${shape.x}px`, top: `${shape.y + shape.h + 4}px` });
    doc.body.append(frame, card);
    const els = elementsIn(root, { x: shape.x, y: shape.y, w: shape.w, h: shape.h }, { x: win.scrollX, y: win.scrollY });
    d = {
      x: Math.round(shape.x),
      y: Math.round(shape.y),
      w: Math.min(MAX_DRAW_SIZE, Math.round(shape.w)),
      h: Math.min(MAX_DRAW_SIZE, Math.round(shape.h)),
      width: shape.width ?? doc.documentElement.clientWidth,
      note: shape.note.slice(0, MAX_VALUE),
      elements: els.map((el) => selectorFor(el, root)),
      frame,
      card,
      num,
      closed: true,
      parts: [],
    };
    drawings.push(d);
    numberItems();
    growNote();
    if (restoring) return;
    text.focus();
    post({ vc: "screen", type: "event", event: { type: "drawing", x: d.x, y: d.y, w: d.w, h: d.h } });
    report();
  };

  /** The innermost element under a page point, or null on the screen's own background. */
  const elementAt = (p: DrawPoint): Element | null => {
    const [el] = elementsIn(root, { x: p[0], y: p[1], w: 1, h: 1 }, { x: win.scrollX, y: win.scrollY });
    return el && el !== root ? el : null;
  };

  /** Draws a mark's strokes and arrows, and moves its outline box, elements and note card to fit them. */
  const layoutMark = (m: Item) => {
    const strokes = m.strokes ?? [];
    const arrows = m.arrows ?? [];
    const svg = m.frame;
    svg.replaceChildren();
    const path = (pts: DrawPoint[], cls = "") => {
      const el = doc.createElementNS(SVG, "polyline");
      el.setAttribute("points", pts.map((p) => p.join(",")).join(" "));
      if (cls) el.setAttribute("class", cls);
      svg.appendChild(el);
    };
    for (const s of strokes) path(s.length === 1 ? [s[0]!, s[0]!] : s);
    for (const a of arrows) {
      path([a.from, a.to]);
      const [l, r] = arrowHead(a.from, a.to);
      path([l, a.to, r]);
    }
    const all = [...strokes.flat(), ...arrows.flatMap((a) => [a.from, a.to])];
    const xs = all.map((p) => p[0]);
    const ys = all.map((p) => p[1]);
    m.x = Math.max(0, Math.round(Math.min(...xs) - MARK_PAD));
    m.y = Math.max(0, Math.round(Math.min(...ys) - MARK_PAD));
    m.w = Math.min(MAX_DRAW_SIZE, Math.round(Math.max(...xs) + MARK_PAD) - m.x);
    m.h = Math.min(MAX_DRAW_SIZE, Math.round(Math.max(...ys) + MARK_PAD) - m.y);
    Object.assign(m.card.style, { left: `${m.x}px`, top: `${m.y + m.h + 4}px` });
    // Elements under the strokes: a few sampled points per stroke, deduplicated.
    const found: Element[] = [];
    for (const s of strokes) {
      const step = Math.max(1, Math.floor(s.length / 12));
      for (let i = 0; i < s.length; i += step) {
        const el = elementAt(s[i]!);
        if (el && !found.includes(el)) found.push(el);
      }
    }
    for (const a of arrows) {
      const from = elementAt(a.from);
      const to = elementAt(a.to);
      if (from) a.fromElement = selectorFor(from, root);
      else delete a.fromElement;
      if (to) a.toElement = selectorFor(to, root);
      else delete a.toElement;
      for (const el of [from, to]) if (el && !found.includes(el)) found.push(el);
    }
    m.elements = found.slice(0, MAX_MARK_ELEMENTS).map((el) => selectorFor(el, root));
  };

  const newMark = (shape: { note: string; width?: number; strokes: DrawPoint[][]; arrows: DrawArrow[]; parts: Item["parts"]; closed: boolean }): Item | null => {
    if (drawings.length >= MAX_DRAWINGS) return null;
    const svg = doc.createElementNS(SVG, "svg");
    svg.setAttribute("class", "vc-mark");
    let m!: Item;
    const { card, num, growNote } = noteCard(shape.note, "What about this?", () => m);
    doc.body.append(svg, card);
    m = { kind: "mark", x: 0, y: 0, w: 0, h: 0, width: shape.width ?? doc.documentElement.clientWidth, note: shape.note.slice(0, MAX_VALUE), elements: [], strokes: shape.strokes, arrows: shape.arrows, frame: svg, card, num, closed: shape.closed, parts: shape.parts };
    drawings.push(m);
    numberItems();
    layoutMark(m);
    growNote();
    return m;
  };

  /** Adds a finished stroke or arrow to the open mark, or starts a mark with it. */
  const addPart = (part: { stroke: DrawPoint[] } | { arrow: DrawArrow }) => {
    let m = openMark();
    if (m && m.parts.length >= MAX_MARK_PARTS) {
      m.closed = true;
      m = undefined;
    }
    if (!m) {
      m = newMark({ note: "", strokes: [], arrows: [], parts: [], closed: false }) ?? undefined;
      if (!m) return;
    }
    if ("stroke" in part) {
      m.strokes!.push(part.stroke);
      m.parts.push("stroke");
    } else {
      m.arrows!.push(part.arrow);
      m.parts.push("arrow");
    }
    layoutMark(m);
    post({ vc: "screen", type: "event", event: { type: "drawing", kind: "mark", x: m.x, y: m.y, w: m.w, h: m.h } });
    report();
  };

  /** Z: takes the last stroke or arrow off the open mark; a mark left empty goes. */
  const undoPart = () => {
    const m = openMark();
    if (!m) return;
    const last = m.parts.pop();
    if (last === "stroke") m.strokes!.pop();
    else if (last === "arrow") m.arrows!.pop();
    if (!m.parts.length) removeItem(m);
    else layoutMark(m);
    report();
  };

  type Drag = { from: DrawPoint; points: DrawPoint[]; ghost: Element };
  let drag: Drag | null = null;
  const at = (e: PointerEvent): DrawPoint => [e.clientX + win.scrollX, e.clientY + win.scrollY];
  const boxOf = (a: DrawPoint, b: DrawPoint) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) });
  const ghostLine = (g: Element, pts: DrawPoint[]) => {
    const line = g.firstElementChild ?? g.appendChild(doc.createElementNS(SVG, "polyline"));
    line.setAttribute("points", pts.map((p) => p.join(",")).join(" "));
  };

  doc.addEventListener("pointerdown", (e) => {
    const t = e.target as Element | null;
    if (!drawing || e.button !== 0 || !t || t.closest(".vc-box-note, .vc-comment, .vc-comments")) return;
    e.preventDefault();
    const from = at(e);
    let ghost: Element;
    if (tool === "box") {
      ghost = doc.createElement("div");
      ghost.className = "vc-box vc-box-ghost";
    } else {
      ghost = doc.createElementNS(SVG, "svg");
      ghost.setAttribute("class", "vc-mark vc-mark-ghost");
    }
    // Lifting the pointer outside the frame still ends the box, stroke or arrow.
    (t as Element & { setPointerCapture?: (id: number) => void }).setPointerCapture?.(e.pointerId);
    doc.body.appendChild(ghost);
    drag = { from, points: [from], ghost };
  });

  doc.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const p = at(e);
    if (tool === "box") {
      const b = boxOf(drag.from, p);
      Object.assign((drag.ghost as HTMLElement).style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    } else if (tool === "pen") {
      const last = drag.points.at(-1)!;
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 1) drag.points.push(p);
      ghostLine(drag.ghost, drag.points);
    } else ghostLine(drag.ghost, [drag.from, p]);
  });

  // The browser took the pointer (a scroll, a system gesture): drop the drag, draw nothing.
  doc.addEventListener("pointercancel", () => {
    drag?.ghost.remove();
    drag = null;
  });

  doc.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.ghost.remove();
    const p = at(e);
    if (tool === "box") {
      const b = boxOf(d.from, p);
      if (b.w >= MIN_BOX && b.h >= MIN_BOX) addBox({ ...b, note: "" });
    } else if (tool === "pen") {
      const last = d.points.at(-1)!;
      if (p[0] !== last[0] || p[1] !== last[1]) d.points.push(p);
      const b = boxOf([Math.min(...d.points.map((q) => q[0])), Math.min(...d.points.map((q) => q[1]))], [Math.max(...d.points.map((q) => q[0])), Math.max(...d.points.map((q) => q[1]))]);
      // A click is not a stroke.
      if (Math.max(b.w, b.h) < 3) return;
      const stroke = thin(simplify(d.points), MAX_STROKE_POINTS).map(([x, y]): DrawPoint => [Math.round(x), Math.round(y)]);
      addPart({ stroke });
    } else {
      if (Math.hypot(p[0] - d.from[0], p[1] - d.from[1]) < MIN_ARROW) return;
      addPart({ arrow: { from: [Math.round(d.from[0]), Math.round(d.from[1])], to: [Math.round(p[0]), Math.round(p[1])] } });
    }
  });

  return {
    state: () =>
      drawings.map((d) => {
        const box = { x: d.x, y: d.y, w: d.w, h: d.h, width: d.width, note: d.note, elements: d.elements };
        if (d.kind !== "mark") return box;
        return { kind: "mark", ...box, strokes: (d.strokes ?? []).map((s) => s.map((p): DrawPoint => [p[0], p[1]])), arrows: (d.arrows ?? []).map((a) => ({ ...a })) };
      }),
    active: () => drawing,
    setActive,
    setTool,
    postMode,
    undoPart,
    hasOpenMark: () => Boolean(openMark()),
    closeMark,
    apply: (raw) => {
      for (const d of drawings.splice(0)) {
        d.frame.remove();
        d.card.remove();
      }
      // Junk is skipped first; addBox and newMark stop at MAX_DRAWINGS.
      const boxes = Array.isArray(raw.drawings) ? raw.drawings.slice(0, MAX_DRAWINGS * 4) : [];
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
      const point = (v: unknown): DrawPoint | null => {
        if (!Array.isArray(v) || v.length !== 2) return null;
        const [x, y] = [num(v[0]), num(v[1])];
        return x === null || y === null ? null : [x, y];
      };
      for (const b of boxes) {
        if (!isRecord(b)) continue;
        if (b.kind === "mark") {
          // A mark's size comes from its strokes, so a flat line is fine here.
          const strokes = (Array.isArray(b.strokes) ? b.strokes : [])
            .map((s) => (Array.isArray(s) ? s.slice(0, MAX_STROKE_POINTS).map(point).filter((p): p is DrawPoint => p !== null) : []))
            .filter((s) => s.length);
          const arrows = (Array.isArray(b.arrows) ? b.arrows : []).flatMap((a): DrawArrow[] => {
            const from = isRecord(a) ? point(a.from) : null;
            const to = isRecord(a) ? point(a.to) : null;
            return from && to ? [{ from, to }] : [];
          });
          const parts: Item["parts"] = [...strokes.map(() => "stroke" as const), ...arrows.map(() => "arrow" as const)].slice(0, MAX_MARK_PARTS);
          if (!parts.length) continue;
          newMark({
            note: typeof b.note === "string" ? b.note : "",
            width: num(b.width) ?? undefined,
            strokes: strokes.slice(0, parts.filter((p) => p === "stroke").length),
            arrows: arrows.slice(0, parts.filter((p) => p === "arrow").length),
            parts,
            closed: true,
          });
          continue;
        }
        const [x, y, w, h] = [num(b.x), num(b.y), num(b.w), num(b.h)];
        if (x === null || y === null || w === null || h === null || w < MIN_BOX || h < MIN_BOX) continue;
        addBox({ x, y, w, h, note: typeof b.note === "string" ? b.note : "", width: num(b.width) ?? undefined }, true);
      }
    },
  };
}
