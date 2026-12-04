// Runs inside the screen frame (served from the screen port, cross-origin to the app; CSP: no network).
// It reports screen state to the parent with postMessage and nothing else.
import "./frame.css";
import { DOUBLE_ESC_MS, DRAW_TOOLS, QUOTE_MAX, type DrawArrow, type DrawPoint, type DrawTool, type Drawing, type FrameMsg, type ParentMsg, type ScreenState } from "../frame-protocol";

type Post = (m: FrameMsg) => void;

/** fx/fy: where the pin sits inside its element, as a fraction of its box, so the pin follows the element. */
/** `carried`: came over from the earlier version of the screen. */
type Comment = { n: number; el: Element; fx: number; fy: number; note: string; carried: boolean; pin: HTMLElement; outline: HTMLElement; card: HTMLElement; item: HTMLElement; label: HTMLElement };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Footer line next to Send, per the Build contract: "Picked: Toolbar · 1 comment" or "Rank set · 2 sliders · 2 comments".
 * Fields are left out (contract rows "Footer summary"); `label` turns a choice value into the option's title.
 */
export function summarize(s: ScreenState, rankTouched: boolean, label: (choice: string) => string = (c) => c): string {
  const parts: string[] = [];
  if (s.choices.length) parts.push(`Picked: ${s.choices.map(label).join(", ")}`);
  const mix = Object.entries(s.mix ?? {});
  if (mix.length) parts.push(mix.map(([part, choice]) => `${part} from ${label(choice)}`).join(", "));
  if (rankTouched) parts.push("Rank set");
  const sliders = Object.keys(s.sliders).length;
  if (sliders) parts.push(plural(sliders, "slider"));
  if (s.comments.length) parts.push(plural(s.comments.length, "comment"));
  if (s.drawings?.length) parts.push(plural(s.drawings.length, "drawing"));
  const scored = Object.keys(s.scores ?? {}).length;
  if (scored) parts.push(`${plural(scored, "option")} scored`);
  return parts.length ? parts.join(" · ") : "Nothing picked yet";
}

/** An option's title: its heading, else its text without the letter badge, else the value. */
export function choiceTitle(el: Element | null, value: string): string {
  if (!el) return value;
  const heading = el.querySelector("h1, h2, h3, h4, .card-body > :first-child");
  const text = heading ? heading.cloneNode(true) as Element : el.cloneNode(true) as Element;
  text.querySelectorAll(".letter, .recommended").forEach((n) => n.remove());
  const t = (text.textContent ?? "").replace(/\s+/g, " ").trim();
  return t ? (t.length > 40 ? t.slice(0, 39) + "…" : t) : value;
}

/** Stable CSS selector: #id when unique, else a :nth-of-type path from the nearest id'd ancestor or the screen root. */
export function selectorFor(el: Element, root: Element): string {
  const doc = el.ownerDocument;
  const esc = (s: string) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, "\\$&"));
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur !== root && cur !== doc.documentElement) {
    // A rank row is named by its value, not its position: rows move after the comment is pinned.
    const item = cur.getAttribute("data-item");
    const rank = cur.parentElement?.getAttribute("data-rank");
    if (item !== null && rank != null) {
      parts.unshift(`[data-rank="${esc(rank)}"] > [data-item="${esc(item)}"]`);
      return parts.join(" > ");
    }
    // Handles, numbers and labels the runtime added are not the author's markup: name their owner instead.
    if (Array.from(cur.classList).some((c) => c.startsWith("vc-"))) {
      parts.length = 0;
      cur = cur.parentElement;
      continue;
    }
    if (cur.id && doc.querySelectorAll(`#${esc(cur.id)}`).length === 1) {
      parts.unshift(`#${esc(cur.id)}`);
      return parts.join(" > ");
    }
    const tag = cur.tagName.toLowerCase();
    const parent: Element | null = cur.parentElement;
    const same = parent ? Array.from(parent.children).filter((c) => c.tagName === cur!.tagName) : [];
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag);
    cur = parent;
  }
  // A click on the screen's own background comments on the whole screen (Phase 5: was "#vc-screen > ").
  const rootSel = root.id ? `#${esc(root.id)}` : ":scope";
  return parts.length ? `${rootSel} > ${parts.join(" > ")}` : rootSel;
}

export type Runtime = {
  state: () => ScreenState;
  setCommentMode: (on: boolean) => void;
  commentMode: () => boolean;
  setDrawMode: (on: boolean) => void;
  drawMode: () => boolean;
  handle: (m: ParentMsg) => void;
  /** Puts saved picks back: choices, fields, rank order, sliders and comments. */
  apply: (s: unknown, opts?: { from?: string; carried?: boolean }) => void;
};

/** Most comments a restore re-creates. */
const RESTORE_MAX_COMMENTS = 100;
/** Most boxes on one screen; each becomes a cropped image for Claude. */
export const MAX_DRAWINGS = 10;
/** Smaller drags are taken as clicks, not boxes. */
const MIN_BOX = 8;
/** Most element selectors reported per box. */
const MAX_BOX_ELEMENTS = 5;
/** Most points in one pen stroke after simplifying; the server checks the same number. */
export const MAX_STROKE_POINTS = 200;
/** Most strokes plus arrows in one mark; the server checks the same number. */
export const MAX_MARK_PARTS = 12;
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

/** A one-line note field that grows with its text, so a longer note stays readable beside its box or pin. */
function autoGrow(text: HTMLTextAreaElement): () => void {
  const grow = () => {
    text.style.height = "auto";
    if (text.scrollHeight) text.style.height = `${text.scrollHeight}px`;
  };
  text.addEventListener("input", grow);
  return grow;
}

/** A note field keys like the chat box: Enter finishes the note and leaves the field, Shift+Enter adds a line. */
function enterLeaves(text: HTMLTextAreaElement): void {
  text.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    text.blur();
  });
}

export function install(doc: Document, post: Post): Runtime {
  const win = doc.defaultView!;
  const root = doc.getElementById("vc-screen") ?? doc.body;
  let commenting = false;
  let rankTouched = false;
  const comments: Comment[] = [];
  let counter = 0;
  const title = (value: string) =>
    choiceTitle(Array.from(root.querySelectorAll<HTMLElement>("[data-choice]")).find((el) => el.dataset.choice === value) ?? null, value);

  const list = doc.createElement("div");
  list.className = "vc-comments";
  doc.body.appendChild(list);

  const choices = () => Array.from(root.querySelectorAll(".selected[data-choice]")).map((el) => (el as HTMLElement).dataset.choice!);

  // ---- Scoring matrix: an options container with data-criteria gets a 1..N rating row per criterion on each option.
  /** Choice value → criterion → score. */
  const scored = new Map<string, Map<string, number>>();
  type ScoreRow = { choice: string; criterion: string; buttons: HTMLButtonElement[] };
  const scoreRows: ScoreRow[] = [];
  const totals = new Map<string, HTMLElement>();
  const criteriaOf = (container: Element) =>
    [...new Set((container.getAttribute("data-criteria") ?? "").split(",").map((c) => c.trim()).filter(Boolean))].slice(0, 8);
  for (const container of Array.from(root.querySelectorAll<HTMLElement>("[data-criteria]"))) {
    const criteria = criteriaOf(container);
    const scale = Math.min(10, Math.max(2, Number(container.getAttribute("data-scale")) || 5));
    if (!criteria.length) continue;
    for (const option of Array.from(container.querySelectorAll<HTMLElement>("[data-choice]"))) {
      if (option.closest("[data-criteria]") !== container) continue;
      const choice = option.dataset.choice!;
      const grid = doc.createElement("div");
      grid.className = "vc-scores";
      for (const criterion of criteria) {
        const row = doc.createElement("div");
        row.className = "vc-score-row";
        row.setAttribute("role", "radiogroup");
        row.setAttribute("aria-label", `${criterion} for ${choice}`);
        const name = doc.createElement("span");
        name.className = "vc-score-name";
        name.textContent = criterion;
        row.appendChild(name);
        const buttons: HTMLButtonElement[] = [];
        for (let n = 1; n <= scale; n++) {
          const b = doc.createElement("button");
          b.type = "button";
          b.className = "vc-score";
          b.textContent = String(n);
          b.setAttribute("role", "radio");
          b.dataset.vcScore = String(n);
          buttons.push(b);
          row.appendChild(b);
        }
        grid.appendChild(row);
        scoreRows.push({ choice, criterion, buttons });
      }
      const total = doc.createElement("div");
      total.className = "vc-score-total";
      grid.appendChild(total);
      totals.set(choice, total);
      option.appendChild(grid);
    }
  }
  const showScores = () => {
    for (const r of scoreRows) {
      const v = scored.get(r.choice)?.get(r.criterion) ?? 0;
      r.buttons.forEach((b, i) => {
        b.setAttribute("aria-checked", String(i + 1 === v));
        b.classList.toggle("vc-on", i < v);
      });
    }
    for (const [choice, el] of totals) {
      const s = scored.get(choice);
      const sum = s ? [...s.values()].reduce((a, b) => a + b, 0) : 0;
      el.textContent = s?.size ? `Total ${sum}` : "";
    }
  };
  showScores();
  const scores = (): Record<string, Record<string, number>> | undefined => {
    const out = Object.fromEntries([...scored].filter(([, m]) => m.size).map(([c, m]) => [c, Object.fromEntries(m)]));
    return Object.keys(out).length ? out : undefined;
  };
  const scoreClick = (target: Element): boolean => {
    const b = target.closest<HTMLButtonElement>(".vc-score");
    const row = b && scoreRows.find((r) => r.buttons.includes(b));
    if (!b || !row) return false;
    const n = Number(b.dataset.vcScore);
    const m = scored.get(row.choice) ?? new Map<string, number>();
    // Clicking the score already set clears it.
    if (m.get(row.criterion) === n) m.delete(row.criterion);
    else m.set(row.criterion, n);
    scored.set(row.choice, m);
    showScores();
    post({ vc: "screen", type: "event", event: { type: "score", choice: row.choice, criterion: row.criterion, score: m.get(row.criterion) ?? null } });
    report();
    return true;
  };

  // ---- Mix and match: an option's [data-part] can be taken into the pick from another option.
  /** Part name → the choice value whose version of the part the user took. */
  const mixed = new Map<string, string>();
  const partOf = (el: Element) => {
    const part = el.closest<HTMLElement>("[data-part]");
    const choice = part?.closest<HTMLElement>("[data-choice]");
    return part && choice && root.contains(choice) ? { part: part.dataset.part!, choice: choice.dataset.choice! } : null;
  };
  /** Parts the user can mix: a name used in at least two options. */
  const mixable = (() => {
    const seen = new Map<string, Set<string>>();
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-choice] [data-part]"))) {
      const at = partOf(el);
      if (at?.part) (seen.get(at.part) ?? seen.set(at.part, new Set()).get(at.part)!).add(at.choice);
    }
    return new Set([...seen].filter(([, c]) => c.size > 1).map(([p]) => p));
  })();
  const partButtons: { button: HTMLButtonElement; el: HTMLElement; part: string; choice: string }[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-choice] [data-part]"))) {
    const at = partOf(el);
    if (!at || !mixable.has(at.part)) continue;
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "vc-part-use";
    // An attribute, not a vc- class: selectorFor skips vc- classed elements as the runtime's own.
    el.setAttribute("data-vc-mixable", "");
    el.appendChild(button);
    partButtons.push({ button, el, ...at });
  }
  const showMix = () => {
    for (const b of partButtons) {
      const on = mixed.get(b.part) === b.choice;
      b.button.textContent = on ? `✓ ${b.part} from here` : `Use this ${b.part}`;
      b.button.setAttribute("aria-pressed", String(on));
      b.button.title = on ? `Your pick takes its ${b.part} from this option; click to undo` : `Take this ${b.part} into your pick, whichever option you picked`;
      b.el.toggleAttribute("data-vc-mixed", on);
    }
  };
  showMix();
  /** Mixed parts, less any taken from the option that is picked anyway. */
  const mix = (picked: string[]): Record<string, string> | undefined => {
    const out = Object.fromEntries([...mixed].filter(([, c]) => !(picked.length === 1 && picked[0] === c)));
    return Object.keys(out).length ? out : undefined;
  };

  const fields = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const el of Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input[name], select[name], textarea[name]"))) {
      if (el instanceof win.HTMLInputElement) {
        if (el.type === "range") continue;
        if (el.type === "radio") {
          if (el.checked) out[el.name] = el.value;
          else if (!(el.name in out)) out[el.name] = "";
          continue;
        }
        if (el.type === "checkbox") {
          out[el.name] = String(el.checked);
          continue;
        }
      }
      out[el.name] = el.value;
    }
    return out;
  };

  const rankItems = (list: Element) => Array.from(list.children).filter((c) => !c.classList.contains("vc-pin"));
  const rankLabel = (item: Element) => (item as HTMLElement).dataset.item ?? item.querySelector(".vc-rank-label")?.textContent?.trim() ?? item.textContent?.trim() ?? "";
  const ranks = (): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const l of Array.from(root.querySelectorAll<HTMLElement>("[data-rank]"))) out[l.dataset.rank!] = rankItems(l).map(rankLabel);
    return out;
  };

  const sliders = (): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const el of Array.from(root.querySelectorAll<HTMLInputElement>('input[type="range"][name]'))) out[el.name] = Number(el.value);
    return out;
  };

  /** Options whose title carries the recommendation tag (the tag choiceTitle strips from the title). */
  const recommended = () => [
    ...new Set(Array.from(root.querySelectorAll<HTMLElement>("[data-choice]")).filter((el) => el.querySelector(".recommended")).map((el) => el.dataset.choice!)),
  ];

  const state = (): ScreenState => {
    const picked = choices();
    const rec = recommended();
    const m = mix(picked);
    const notes = comments.map((c) => {
      const at = c.el.closest<HTMLElement>("[data-choice]");
      const part = c.el.closest<HTMLElement>("[data-part]");
      return {
        selector: selectorFor(c.el, root),
        note: c.note,
        ...(c.carried ? { carried: true } : {}),
        ...(at && root.contains(at) ? { choice: at.dataset.choice! } : {}),
        ...(part && root.contains(part) && part.dataset.part ? { part: part.dataset.part } : {}),
      };
    });
    const sc = scores();
    const shapes: Drawing[] = drawings.map((d) => {
      const box = { x: d.x, y: d.y, w: d.w, h: d.h, width: d.width, note: d.note, elements: d.elements };
      if (d.kind !== "mark") return box;
      return { kind: "mark", ...box, strokes: (d.strokes ?? []).map((s) => s.map((p): DrawPoint => [p[0], p[1]])), arrows: (d.arrows ?? []).map((a) => ({ ...a })) };
    });
    const named = [...picked, ...rec, ...Object.values(m ?? {}), ...Object.keys(sc ?? {}), ...notes.flatMap((n) => (n.choice ? [n.choice] : []))];
    return {
      choices: picked,
      fields: fields(),
      ranks: ranks(),
      sliders: sliders(),
      comments: notes,
      // Titles of every option the result names, so the decision log reads as words, not values.
      labels: Object.fromEntries([...new Set(named)].map((v) => [v, title(v)])),
      recommended: rec,
      ...(m ? { mix: m } : {}),
      ...(shapes.length ? { drawings: shapes } : {}),
      ...(sc ? { scores: sc } : {}),
    };
  };


  const report = () => {
    relayout();
    const s = state();
    post({ vc: "screen", type: "state", state: s, summary: summarize(s, rankTouched, title) });
  };

  // ---- Choices (helper.js toggleSelect, by delegation: CSP blocks inline onclick)
  const select = (el: HTMLElement) => {
    const container = el.parentElement?.closest("[data-multiselect], .options, .cards");
    const multi = container?.hasAttribute("data-multiselect") ?? false;
    if (multi) el.classList.toggle("selected");
    else {
      const scope = container ?? root;
      for (const o of Array.from(scope.querySelectorAll(".selected[data-choice]"))) if (o !== el) o.classList.remove("selected");
      el.classList.add("selected");
    }
    post({ vc: "screen", type: "event", event: { type: "click", choice: el.dataset.choice!, text: (el.textContent ?? "").trim().slice(0, 200) } });
    report();
  };

  // ---- Live CSS variables: screens have no scripts, so sliders and ranks drive the mockup through CSS.
  const cssName = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");
  const setVar = (name: string, value: string) => doc.documentElement.style.setProperty(`--${cssName(name)}`, value);

  // ---- Ranks: handles, numbers, drag and Alt+Arrow keys; --rank-<list>-<item> = position from 1
  const renumber = (l: Element) =>
    rankItems(l).forEach((item, i) => {
      const n = item.querySelector(".vc-rank-n");
      if (n) n.textContent = String(i + 1);
      setVar(`rank-${(l as HTMLElement).dataset.rank ?? ""}-${rankLabel(item)}`, String(i + 1));
    });
  for (const l of Array.from(root.querySelectorAll<HTMLElement>("[data-rank]"))) {
    for (const item of rankItems(l) as HTMLElement[]) {
      if (!item.dataset.item) item.dataset.item = (item.textContent ?? "").trim();
      const label = doc.createElement("span");
      label.className = "vc-rank-label";
      while (item.firstChild) label.appendChild(item.firstChild);
      const handle = doc.createElement("span");
      handle.className = "vc-handle";
      handle.textContent = "⋮⋮";
      const n = doc.createElement("span");
      n.className = "vc-rank-n";
      item.append(handle, n, label);
      item.draggable = true;
      item.tabIndex = 0;
      item.setAttribute("aria-roledescription", "sortable item");
    }
    renumber(l);
    let dragging: HTMLElement | null = null;
    l.addEventListener("dragstart", (e) => {
      dragging = (e.target as HTMLElement).closest("[data-rank] > *");
      dragging?.classList.add("vc-dragging");
    });
    l.addEventListener("dragover", (e) => {
      if (!dragging) return;
      e.preventDefault();
      const over = (e.target as HTMLElement).closest("[data-rank] > *");
      if (!over || over === dragging || over.parentElement !== l) return;
      const after = (e as DragEvent).clientY > over.getBoundingClientRect().top + over.getBoundingClientRect().height / 2;
      l.insertBefore(dragging, after ? over.nextSibling : over);
      renumber(l);
    });
    l.addEventListener("dragend", () => {
      dragging?.classList.remove("vc-dragging");
      dragging = null;
      rankTouched = true;
      report();
    });
    l.addEventListener("keydown", (e) => {
      const item = (e.target as HTMLElement).closest("[data-rank] > *") as HTMLElement | null;
      if (!item || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      e.preventDefault();
      const sib = e.key === "ArrowUp" ? item.previousElementSibling : item.nextElementSibling?.nextElementSibling ?? null;
      if (e.key === "ArrowUp" && !sib) return;
      l.insertBefore(item, sib);
      item.focus();
      renumber(l);
      rankTouched = true;
      report();
    });
  }

  // ---- Sliders: live value next to the track
  for (const el of Array.from(root.querySelectorAll<HTMLInputElement>('input[type="range"][name]'))) {
    let out = root.querySelector<HTMLElement>(`[data-value-for="${el.name}"]`);
    if (!out) {
      out = doc.createElement("span");
      out.className = "vc-slider-value";
      el.insertAdjacentElement("afterend", out);
    }
    // --<name> carries the unit (370px), --<name>-n the bare number for calc().
    const show = () => {
      out!.textContent = `${el.value}${el.dataset.unit ? " " + el.dataset.unit : ""}`;
      setVar(el.name, `${el.value}${el.dataset.unit ?? ""}`);
      setVar(`${el.name}-n`, el.value);
    };
    show();
    el.addEventListener("input", show);
    el.addEventListener("change", report);
  }

  // ---- Comments (pick B): mode button in the pane header or key C; pins, outline, editable list
  const place = (c: Comment) => {
    const r = c.el.getBoundingClientRect();
    c.outline.style.left = `${r.left + win.scrollX - 3}px`;
    c.outline.style.top = `${r.top + win.scrollY - 3}px`;
    c.outline.style.width = `${r.width + 6}px`;
    c.outline.style.height = `${r.height + 6}px`;
    c.pin.style.left = `${r.left + c.fx * r.width + win.scrollX}px`;
    c.pin.style.top = `${r.top + c.fy * r.height + win.scrollY}px`;
    // The note lives beside its dot; flip to the left of the dot when it would run off the right edge.
    const px = r.left + c.fx * r.width + win.scrollX;
    const vw = doc.documentElement.clientWidth;
    const flip = vw > 0 && px + 16 + c.card.offsetWidth > vw + win.scrollX && px - 16 - c.card.offsetWidth >= win.scrollX;
    c.card.classList.toggle("vc-flip", flip);
    c.card.style.left = `${flip ? px - 16 - c.card.offsetWidth : px + 16}px`;
    c.card.style.top = `${r.top + c.fy * r.height + win.scrollY - 10}px`;
  };
  // Sliders, rank moves, CSS transitions and window resizes all move elements: re-place every pin.
  const relayout = () => comments.forEach(place);
  const resized = typeof ResizeObserver !== "undefined" ? new ResizeObserver(relayout) : null;
  const fraction = (v: number, start: number, size: number) => (size > 0 ? Math.min(1, Math.max(0, (v - start) / size)) : 0.5);

  const renumberComments = () => {
    comments.forEach((c, i) => {
      c.n = i + 1;
      c.pin.textContent = String(c.n);
      c.card.querySelector("b")!.textContent = String(c.n);
      c.item.querySelector("b")!.textContent = String(c.n);
    });
    // The top-right index is an anchor list (jump to, remove, overview); the editable note sits beside its dot.
    // It floats over the page, so the author's markup is left untouched: selectors stay valid.
    doc.body.classList.toggle("vc-has-comments", comments.length > 0);
    relayout();
  };

  /** `restoring`: put back from a saved state, so no focus jump and no click event for the log. */
  /** `from`: the comment was carried over from that earlier screen (a tag on its card says so). */
  const addComment = (el: Element, x: number, y: number, note = "", restoring = false, from: string | null = null) => {
    const pin = doc.createElement("div");
    pin.className = "vc-pin";
    const outline = doc.createElement("div");
    outline.className = "vc-outline";
    const card = doc.createElement("div");
    card.className = "vc-comment";
    const num = doc.createElement("b");
    const text = doc.createElement("textarea");
    text.rows = 1;
    text.placeholder = "What should change here?";
    text.value = note;
    const growNote = autoGrow(text);
    enterLeaves(text);
    const del = doc.createElement("button");
    del.type = "button";
    del.title = "Remove comment";
    del.textContent = "×";
    card.append(num, text, del);
    if (from !== null) {
      const tag = doc.createElement("span");
      tag.className = "vc-from";
      tag.textContent = `from ${from}`;
      tag.title = "Carried over from the earlier version; remove it with × if it no longer applies";
      card.insertBefore(tag, text);
    }
    const item = doc.createElement("div");
    item.className = "vc-index-item";
    item.tabIndex = 0;
    item.setAttribute("role", "button");
    const inum = doc.createElement("b");
    const label = doc.createElement("span");
    const idel = doc.createElement("button");
    idel.type = "button";
    idel.title = "Remove comment";
    idel.textContent = "×";
    item.append(inum, label, idel);
    list.appendChild(item);
    doc.body.append(outline, pin, card);
    const r = el.getBoundingClientRect();
    const c: Comment = { n: ++counter, el, fx: fraction(x, r.left, r.width), fy: fraction(y, r.top, r.height), note, carried: from !== null, pin, outline, card, item, label };
    comments.push(c);
    const showLabel = () => {
      c.label.textContent = c.note.trim() || "(no note yet)";
      c.item.classList.toggle("empty", !c.note.trim());
    };
    showLabel();
    renumberComments();
    growNote();
    place(c);
    resized?.observe(el);
    text.addEventListener("input", () => {
      c.note = text.value;
      showLabel();
      report();
    });
    const remove = (e: Event) => {
      e.stopPropagation();
      comments.splice(comments.indexOf(c), 1);
      if (!comments.some((o) => o.el === el)) resized?.unobserve(el);
      card.remove();
      item.remove();
      pin.remove();
      outline.remove();
      renumberComments();
      report();
    };
    del.addEventListener("click", remove);
    idel.addEventListener("click", remove);
    const jump = () => {
      pin.scrollIntoView?.({ block: "center", behavior: "smooth" });
      text.focus({ preventScroll: true });
      for (const k of [pin, card, outline]) {
        k.classList.remove("vc-flash");
        void k.offsetWidth;
        k.classList.add("vc-flash");
      }
    };
    item.addEventListener("click", jump);
    item.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target === item) {
        e.preventDefault();
        jump();
      }
    });
    if (restoring) return c;
    text.focus();
    post({ vc: "screen", type: "event", event: { type: "comment", selector: selectorFor(el, root) } });
    report();
    return c;
  };

  const setCommentMode = (on: boolean) => {
    commenting = on;
    doc.body.classList.toggle("vc-commenting", on);
    if (on && drawing) {
      setDrawMode(false);
      post({ vc: "screen", type: "draw-mode", on: false });
    }
  };

  // ---- Drawings in draw mode (pane button or key D), each with a note. Tools (B/W/A in draw mode):
  // Box drags a box; Pen and Arrow add strokes and arrows to the open mark, which shares one note.
  const SVG = "http://www.w3.org/2000/svg";
  /** `frame`: the box's div, or the mark's SVG. A mark stays open for more strokes until `closed`. */
  type Item = Drawing & { frame: Element; card: HTMLElement; num: HTMLElement; closed: boolean; parts: ("stroke" | "arrow")[] };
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
  const setDrawMode = (on: boolean, nextTool?: DrawTool) => {
    drawing = on;
    doc.body.classList.toggle("vc-drawing", on);
    if (!on) closeMark();
    if (nextTool) setTool(nextTool);
    else showTool();
    if (on && commenting) {
      setCommentMode(false);
      post({ vc: "screen", type: "comment-mode", on: false });
    }
  };
  const postDrawMode = () => post({ vc: "screen", type: "draw-mode", on: drawing, tool });
  const numberItems = () => drawings.forEach((d, i) => (d.num.textContent = `${d.kind === "mark" ? "〰" : "▭"}${i + 1}`));
  const noteCard = (note: string, placeholder: string, d: () => Item) => {
    const card = doc.createElement("div");
    card.className = "vc-box-note";
    const num = doc.createElement("b");
    const text = doc.createElement("textarea");
    text.rows = 1;
    text.placeholder = placeholder;
    text.value = note;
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
      w: Math.round(shape.w),
      h: Math.round(shape.h),
      width: shape.width ?? doc.documentElement.clientWidth,
      note: shape.note,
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
    m.w = Math.round(Math.max(...xs) + MARK_PAD) - m.x;
    m.h = Math.round(Math.max(...ys) + MARK_PAD) - m.y;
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
    m = { kind: "mark", x: 0, y: 0, w: 0, h: 0, width: shape.width ?? doc.documentElement.clientWidth, note: shape.note, elements: [], strokes: shape.strokes, arrows: shape.arrows, frame: svg, card, num, closed: shape.closed, parts: shape.parts };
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
      // Lifting the pointer outside the frame still ends the stroke.
      (t as Element & { setPointerCapture?: (id: number) => void }).setPointerCapture?.(e.pointerId);
    }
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

  doc.addEventListener(
    "click",
    (e) => {
      const target = e.target as Element | null;
      if (!target || list.contains(target) || target.closest(".vc-comment")) return;
      if (target.closest(".vc-score")) {
        // A rating never picks the option it sits in, in any mode.
        e.preventDefault();
        e.stopPropagation();
        scoreClick(target);
        return;
      }
      const use = partButtons.find((b) => b.button === target.closest(".vc-part-use"));
      if (use) {
        e.preventDefault();
        e.stopPropagation();
        if (mixed.get(use.part) === use.choice) mixed.delete(use.part);
        else mixed.set(use.part, use.choice);
        showMix();
        post({ vc: "screen", type: "event", event: { type: "mix", part: use.part, choice: mixed.get(use.part) ?? null } });
        report();
        return;
      }
      if (drawing) {
        // A drag in draw mode makes a box; its click must not also pick an option.
        if (!target.closest(".vc-box-note")) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (commenting) {
        if (!root.contains(target)) return;
        e.preventDefault();
        e.stopPropagation();
        addComment(target, (e as MouseEvent).clientX, (e as MouseEvent).clientY);
        return;
      }
      const choice = target.closest<HTMLElement>("[data-choice]");
      if (choice && root.contains(choice)) select(choice);
    },
    true,
  );

  /** When Escape was last pressed in a field, for Esc Esc. */
  let lastFieldEsc = -Infinity;
  doc.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (typing && e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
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
    } else if (!e.altKey && (e.key === "d" || e.key === "D")) {
      setDrawMode(!drawing);
      postDrawMode();
    } else if (e.key === "Escape" && drawing) {
      setDrawMode(false);
      postDrawMode();
    } else if (drawing && !e.altKey && /^[bwa]$/i.test(e.key)) {
      setTool(({ b: "box", w: "pen", a: "arrow" } as const)[e.key.toLowerCase() as "b" | "w" | "a"]);
      postDrawMode();
    } else if (drawing && !e.altKey && /^z$/i.test(e.key)) {
      undoPart();
    } else if (drawing && e.key === "Enter" && openMark()) {
      closeMark();
    } else if (e.key !== "Shift" && e.key !== "Alt") {
      // Keystrokes stay in the focused frame; pass this one up so the app's view hotkeys (F, Alt+[) work here too.
      post({ vc: "screen", type: "key", key: e.key, code: e.code, shift: e.shiftKey, alt: e.altKey });
    }
  });

  root.addEventListener("input", report);
  root.addEventListener("change", report);
  win.addEventListener("resize", relayout);
  doc.addEventListener("transitionend", relayout);

  // Selected text, so the app can offer to quote it. The user decides whether it reaches the composer.
  let selTimer: ReturnType<typeof setTimeout> | undefined;
  const reportSelection = () => {
    clearTimeout(selTimer);
    selTimer = setTimeout(() => {
      const sel = win.getSelection();
      const text = sel && !sel.isCollapsed && sel.rangeCount ? sel.toString().trim() : "";
      if (!text || (sel?.anchorNode && (list.contains(sel.anchorNode) || sel.anchorNode.parentElement?.closest(".vc-comment")))) return post({ vc: "screen", type: "selection", text: "", rect: null });
      const r = sel!.getRangeAt(0).getBoundingClientRect();
      post({ vc: "screen", type: "selection", text: text.slice(0, QUOTE_MAX), rect: { x: r.left, y: r.top, w: r.width, h: r.height } });
    }, 120);
  };
  doc.addEventListener("selectionchange", reportSelection);
  win.addEventListener("scroll", reportSelection, true);

  /** The element a saved comment selector names, or null when it no longer exists. */
  const findSelector = (sel: string): Element | null => {
    try {
      if (sel === ":scope" || (root.id && sel === `#${root.id}`)) return root;
      const el = sel.startsWith(":scope") ? root.querySelector(sel) : doc.querySelector(sel);
      return el && (el === root || root.contains(el)) ? el : null;
    } catch {
      return null;
    }
  };

  const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

  const apply = (raw: unknown, opts: { from?: string; carried?: boolean } = {}) => {
    if (!isRecord(raw)) return;
    const picked = new Set(strings(raw.choices));
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-choice]"))) el.classList.toggle("selected", picked.has(el.dataset.choice!));

    const f = isRecord(raw.fields) ? raw.fields : {};
    for (const el of Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input[name], select[name], textarea[name]"))) {
      const v = f[el.name];
      if (typeof v !== "string") continue;
      if (el instanceof win.HTMLInputElement) {
        if (el.type === "range") continue;
        if (el.type === "radio") {
          el.checked = el.value === v;
          continue;
        }
        if (el.type === "checkbox") {
          el.checked = v === "true";
          continue;
        }
      }
      el.value = v;
    }

    const r = isRecord(raw.ranks) ? raw.ranks : {};
    for (const l of Array.from(root.querySelectorAll<HTMLElement>("[data-rank]"))) {
      const order = strings(r[l.dataset.rank!]);
      if (!order.length) continue;
      const items = rankItems(l);
      const before = items.map(rankLabel).join("\n");
      const at = (item: Element) => {
        const i = order.indexOf(rankLabel(item));
        return i < 0 ? order.length : i;
      };
      // Items the saved order does not name keep their place after the named ones.
      const sorted = items.map((item, i) => ({ item, i })).sort((a, b) => at(a.item) - at(b.item) || a.i - b.i);
      for (const { item } of sorted) l.appendChild(item);
      renumber(l);
      if (rankItems(l).map(rankLabel).join("\n") !== before) rankTouched = true;
    }

    const sl = isRecord(raw.sliders) ? raw.sliders : {};
    for (const el of Array.from(root.querySelectorAll<HTMLInputElement>('input[type="range"][name]'))) {
      const v = sl[el.name];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      el.value = String(v);
      // Updates the value label and the CSS variables, as dragging does.
      el.dispatchEvent(new win.Event("input"));
    }

    scored.clear();
    const sr = isRecord(raw.scores) ? raw.scores : {};
    for (const [choice, row] of Object.entries(sr)) {
      if (!isRecord(row)) continue;
      for (const [criterion, v] of Object.entries(row)) {
        const r = scoreRows.find((x) => x.choice === choice && x.criterion === criterion);
        if (!r || typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > r.buttons.length) continue;
        (scored.get(choice) ?? scored.set(choice, new Map()).get(choice)!).set(criterion, v);
      }
    }
    showScores();

    mixed.clear();
    const mx = isRecord(raw.mix) ? raw.mix : {};
    for (const [part, choice] of Object.entries(mx)) {
      if (typeof choice === "string" && partButtons.some((b) => b.part === part && b.choice === choice)) mixed.set(part, choice);
    }
    showMix();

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
        newMark({ note: typeof b.note === "string" ? b.note : "", width: num(b.width) ?? undefined, strokes: strokes.slice(0, parts.filter((p) => p === "stroke").length), arrows: arrows.slice(0, parts.filter((p) => p === "arrow").length), parts, closed: true });
        continue;
      }
      const [x, y, w, h] = [num(b.x), num(b.y), num(b.w), num(b.h)];
      if (x === null || y === null || w === null || h === null || w < MIN_BOX || h < MIN_BOX) continue;
      addBox({ x, y, w, h, note: typeof b.note === "string" ? b.note : "", width: num(b.width) ?? undefined }, true);
    }

    const saved = Array.isArray(raw.comments) ? raw.comments.slice(0, RESTORE_MAX_COMMENTS) : [];
    for (const c of saved) {
      if (!isRecord(c) || typeof c.selector !== "string" || typeof c.note !== "string") continue;
      const el = findSelector(c.selector);
      if (!el) continue;
      const box = el.getBoundingClientRect();
      const carried = opts.carried === true || c.carried === true;
      addComment(el, box.left + box.width / 2, box.top + box.height / 2, c.note, true, carried ? (opts.from ?? "the earlier version") : null);
    }
    report();
  };

  const handle = (m: ParentMsg) => {
    if (m.type === "collect") {
      const s = state();
      post({ vc: "screen", type: "collected", state: s, summary: summarize(s, rankTouched, title) });
    } else if (m.type === "comment-mode") setCommentMode(Boolean(m.on));
    else if (m.type === "draw-mode") setDrawMode(Boolean(m.on), (DRAW_TOOLS as readonly unknown[]).includes(m.tool) ? m.tool : undefined);
    else if (m.type === "restore") apply(m.state, { from: typeof m.from === "string" ? m.from : undefined, carried: m.carried === true });
  };

  win.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== win.parent) return;
    const d = e.data as ParentMsg | null;
    if (d && typeof d === "object" && d.vc === "parent") handle(d);
  });

  report();
  return { state, setCommentMode, commentMode: () => commenting, setDrawMode, drawMode: () => drawing, handle, apply };
}

if (typeof window !== "undefined" && window.parent !== window) {
  const start = () => install(document, (m) => window.parent.postMessage(m, "*"));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}
