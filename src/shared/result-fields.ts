// The optional fields of a screen result, one descriptor each. A new field is one entry here (its
// type in ResultFieldValues and its descriptor in RESULT_FIELDS) plus a test: the server's check,
// carry-over, decisions.md, the decision record, the HTML export and the footer summary all read
// this list. The core fields (choices, fields, ranks, sliders, comments, message) and the ones every
// renderer uses to name options (labels, recommended) stay explicit where they are used.
//
// Read by the server, the web app and the screen runtime: no server code, no DOM. Renderers that
// need escaping or files get them passed in (HtmlKit).

import { MAX_DRAWINGS, MAX_MARK_PARTS, MAX_STROKE_POINTS } from "./limits.js";
import { CAPS, type Verdict } from "./protocol.js";

/**
 * Boxes the user drew: page coordinates in CSS px at viewport `width`, their note, and the elements
 * each covers. `image` is the cropped screenshot's path, set by the server once it has made one.
 * `kind: "mark"` is pen strokes and arrows with one note; its x/y/w/h is their outline box.
 */
export type ResultDrawing = {
  kind?: "mark";
  x: number;
  y: number;
  w: number;
  h: number;
  width: number;
  note: string;
  elements: string[];
  strokes?: [number, number][][];
  arrows?: { from: [number, number]; to: [number, number]; fromElement?: string; toElement?: string }[];
  image?: string;
};

/** The optional result fields and their types. */
export type ResultFieldValues = {
  /** Mix and match: `data-part` name → the choice whose version of that part the user took. */
  mix?: Record<string, string>;
  /** The user did not decide: "defer" (decide later) or "delegate" (someone else decides; the message says who). */
  verdict?: Verdict;
  drawings?: ResultDrawing[];
  /** Scoring matrix: choice value → criterion → score, for the options the user rated. */
  scores?: Record<string, Record<string, number>>;
  /** The user looked at the mixed pick combined in the screen (Show combined) and sent it so. */
  mixSeen?: true;
  /** Text the user changed in Edit mode (`data-editable`): exact copy, and the text it replaced. */
  edits?: TextEdit[];
  /** Design tokens the user set in the Tokens panel: custom property → value. */
  tokens?: Record<string, string>;
  /** The pane's viewport preset in CSS px, when it was not "fit the pane". */
  viewport?: number;
  /** The theme the user looked at, when it was not light. */
  theme?: "dark";
  /** The user sent the recommendation as it was, with Accept recommended (one click, D4). */
  acceptedDefault?: true;
  /** How sure Claude was of its recommendation (`data-confidence`); the lowest when several are marked. */
  confidence?: Confidence;
};

/** `data-confidence` on a recommendation, most sure first. */
export const CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;
export type Confidence = (typeof CONFIDENCE_LEVELS)[number];

/** The least sure of the levels given; undefined when none is valid. */
export function lowestConfidence(levels: unknown[]): Confidence | undefined {
  let worst = -1;
  for (const l of levels) worst = Math.max(worst, CONFIDENCE_LEVELS.indexOf(l as Confidence));
  return worst < 0 ? undefined : CONFIDENCE_LEVELS[worst];
}

/** The note after "Recommended: X": "confidence low; followed", or "followed" when no confidence was marked. */
export function recommendationNote(followed: boolean | null | undefined, confidence: Confidence | undefined, overridden = "overridden"): string {
  const v = followed === true ? "followed" : followed === false ? overridden : "no option picked";
  return confidence ? `confidence ${confidence}; ${v}` : v;
}

export type TextEdit = { selector: string; choice?: string; before: string; after: string };

export type ResultFieldName = keyof ResultFieldValues;

/** What a log renderer gets beside the value: the pick's option titles. */
export type PickNames = { labels?: Record<string, string> };

/** Helpers the HTML export passes in. `named` gives an option's title and value as HTML. */
export type HtmlKit = {
  esc: (s: string) => string;
  named: (value: string) => string;
  /** A file under the app-session folder as a data: URL, or null. */
  image: (path: string) => string | null;
};

export type ResultField<K extends ResultFieldName> = {
  name: K;
  /** Checks the browser's value (never undefined). Throws on bad input; undefined leaves the field off. */
  check: (raw: unknown) => ResultFieldValues[K] | undefined;
  /** Put back on the next version of the screen (CarriedState). */
  carries: boolean;
  /**
   * decisions.md and the decision record. `item`: a bullet after Picked; `table`: lines after the
   * message (the record puts `### heading` over them). `inRecord: false` leaves the item out of the record.
   */
  log?: (v: NonNullable<ResultFieldValues[K]>, p: PickNames) => { item?: string; table?: { heading: string; lines: string[] } };
  inRecord?: boolean;
  /** The HTML export. `item`: an `<li>` after Recommended; `block`: after the message; `tail`: after comments. */
  html?: (v: NonNullable<ResultFieldValues[K]>, p: PickNames, kit: HtmlKit) => { item?: string; block?: string; tail?: string };
};

/**
 * What the screen runtime needs of a field: the options it names and its footer summary. Kept apart
 * from the descriptors (FIELD_VIEWS), so the runtime bundle carries these and not the checks or renderers.
 */
export type FieldView<K extends ResultFieldName> = {
  /** Choice values the field names, so `labels` may title them. */
  names?: (v: NonNullable<ResultFieldValues[K]>) => string[];
  /** Footer summary next to Send. `pick`: right after "Picked:"; `end`: after comments. */
  summary?: { slot: "pick" | "end"; text: (v: NonNullable<ResultFieldValues[K]>, label: (choice: string) => string) => string };
};

// --- checks -----------------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function checkStr(v: unknown, max: number, what: string): string {
  if (typeof v !== "string") throw new Error(`${what} must be text`);
  if (v.length > max) throw new Error(`${what} is longer than ${max} characters`);
  return v;
}

export function checkEntries(v: unknown, what: string): [string, unknown][] {
  if (v === undefined) return [];
  if (!isObj(v)) throw new Error(`${what} must be an object`);
  const list = Object.entries(v);
  if (list.length > CAPS.entries) throw new Error(`${what} has more than ${CAPS.entries} entries`);
  return list;
}

export function checkList(v: unknown, what: string): unknown[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`${what} must be a list`);
  if (v.length > CAPS.entries) throw new Error(`${what} has more than ${CAPS.entries} entries`);
  return v;
}

// --- shared text ------------------------------------------------------------------------------

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Toolbar (`b`)", or the bare value when the screen gave no title. */
export function namedMd(value: string, labels: Record<string, string> | undefined): string {
  const title = labels?.[value];
  return title && title !== value ? `${oneLine(title)} (\`${value}\`)` : `\`${value}\``;
}

/** A markdown table of the scores, one row per scored option, best total first; [] when nothing was scored. */
export function scoreTable(p: { scores?: Record<string, Record<string, number>> } & PickNames): string[] {
  const rows = Object.entries(p.scores ?? {});
  if (!rows.length) return [];
  const criteria = [...new Set(rows.flatMap(([, r]) => Object.keys(r)))];
  const total = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  const cell = (s: string) => oneLine(s).replace(/\|/g, "\\|");
  return [
    `| Option | ${criteria.map(cell).join(" | ")} | Total |`,
    `| --- | ${criteria.map(() => "---").join(" | ")} | --- |`,
    ...rows.sort((a, b) => total(b[1]) - total(a[1])).map(([c, r]) => `| ${cell(namedMd(c, p.labels))} | ${criteria.map((k) => (k in r ? String(r[k]) : "–")).join(" | ")} | ${total(r)} |`),
  ];
}

/** The verdict line for a pick that was not a decision, or "". */
export function verdictText(p: { verdict?: Verdict }): string {
  return p.verdict === "defer" ? "**Deferred**: decide later" : p.verdict === "delegate" ? "**Delegated**: someone else decides (see the message)" : "";
}

/** "header from Toolbar (`c`), footer from Plain (`a`)", or "" when nothing was mixed in. */
export function mixText(p: { mix?: Record<string, string> } & PickNames): string {
  return Object.entries(p.mix ?? {})
    .map(([part, choice]) => `${oneLine(part)} from ${namedMd(choice, p.labels)}`)
    .join(", ");
}

// --- what the runtime reads: one entry per field, in the order the footer lists them ---------------

const count = (n: number, word: string, suffix = "") => (n ? `${plural(n, word)}${suffix}` : "");

/** Every field must have an entry (the type says so), even an empty one. */
export const FIELD_VIEWS: { [K in ResultFieldName]: FieldView<K> } = {
  mix: { names: (v) => Object.values(v), summary: { slot: "pick", text: (v, label) => Object.entries(v).map(([part, choice]) => `${part} from ${label(choice)}`).join(", ") } },
  mixSeen: { summary: { slot: "pick", text: () => "shown combined" } },
  verdict: {},
  drawings: { summary: { slot: "end", text: (v) => count(v.length, "drawing") } },
  scores: { names: (v) => Object.keys(v), summary: { slot: "end", text: (v) => count(Object.keys(v).length, "option", " scored") } },
  edits: { names: (v) => v.flatMap((e) => (e.choice ? [e.choice] : [])), summary: { slot: "end", text: (v) => count(v.length, "edit") } },
  tokens: { summary: { slot: "end", text: (v) => count(Object.keys(v).length, "token") } },
  viewport: { summary: { slot: "end", text: (v) => `${v} px` } },
  theme: { summary: { slot: "end", text: () => "dark" } },
  acceptedDefault: {},
  confidence: {},
};

// --- the fields -------------------------------------------------------------------------------

const mix = {
  name: "mix",
  carries: true,
  check: (raw) => {
    const m = checkEntries(raw, "mix").map(([k, v]) => [checkStr(k, CAPS.label, "mix part"), checkStr(v, CAPS.label, `mix ${k}`)] as const);
    return m.length ? Object.fromEntries(m) : undefined;
  },
  log: (v, p) => {
    const text = mixText({ mix: v, labels: p.labels });
    return text ? { item: `- **Mixed in:** ${text}` } : {};
  },
  html: (v, p, kit) => {
    const text = mixText({ mix: v, labels: p.labels });
    return text ? { item: `<li><b>Mixed in:</b> ${kit.esc(text).replace(/`([^`]+)`/g, "<code>$1</code>")}</li>` } : {};
  },
} satisfies ResultField<"mix">;

const verdict = {
  name: "verdict",
  carries: false,
  check: (raw) => {
    if (raw === "decide") return undefined;
    if (raw !== "defer" && raw !== "delegate") throw new Error("verdict must be decide, defer or delegate");
    return raw;
  },
  log: (v) => {
    const text = verdictText({ verdict: v });
    return text ? { item: `- **Answer:** ${text}` } : {};
  },
  // A record is of an approved build: whether the mockup's pick was put off no longer matters there.
  inRecord: false,
  html: (v, _p, kit) => {
    const text = verdictText({ verdict: v });
    return text ? { item: `<li><b>Answer:</b> ${kit.esc(text.replace(/\*\*/g, ""))}</li>` } : {};
  },
} satisfies ResultField<"verdict">;

const drawings = {
  name: "drawings",
  carries: false,
  check: (raw) => {
    const list = checkList(raw, "drawings");
    if (list.length > MAX_DRAWINGS) throw new Error(`at most ${MAX_DRAWINGS} drawings`);
    const px = (v: unknown, what: string, max = 100_000) => {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) throw new Error(`${what} must be a number from 0 to ${max}`);
      return Math.round(v);
    };
    const point = (v: unknown, what: string): [number, number] => {
      if (!Array.isArray(v) || v.length !== 2) throw new Error(`${what} must be an [x, y] pair`);
      return [px(v[0], `${what} x`), px(v[1], `${what} y`)];
    };
    const shapes = list.map((d, i): ResultDrawing => {
      if (!isObj(d)) throw new Error(`drawing ${i + 1} must be an object`);
      const what = `drawing ${i + 1}`;
      const shape: ResultDrawing = {
        x: px(d.x, `${what} x`),
        y: px(d.y, `${what} y`),
        w: px(d.w, `${what} w`, 10_000),
        h: px(d.h, `${what} h`, 10_000),
        width: px(d.width, `${what} width`, 4000),
        note: checkStr(d.note, CAPS.value, `${what} note`),
        elements: checkList(d.elements, `${what} elements`).slice(0, 10).map((e, j) => checkStr(e, CAPS.value, `${what} element ${j + 1}`)),
      };
      if (d.kind === undefined) return shape;
      if (d.kind !== "mark") throw new Error(`${what} kind must be mark`);
      const strokes = d.strokes === undefined ? [] : d.strokes;
      const arrows = d.arrows === undefined ? [] : d.arrows;
      if (!Array.isArray(strokes) || !Array.isArray(arrows)) throw new Error(`${what} strokes and arrows must be lists`);
      if (strokes.length + arrows.length > MAX_MARK_PARTS) throw new Error(`${what} has more than ${MAX_MARK_PARTS} strokes and arrows`);
      if (!strokes.length && !arrows.length) throw new Error(`${what} has no strokes or arrows`);
      const checkedStrokes = strokes.map((s, j) => {
        if (!Array.isArray(s) || !s.length) throw new Error(`${what} stroke ${j + 1} must be a list of points`);
        if (s.length > MAX_STROKE_POINTS) throw new Error(`${what} stroke ${j + 1} has more than ${MAX_STROKE_POINTS} points`);
        return s.map((p, k) => point(p, `${what} stroke ${j + 1} point ${k + 1}`));
      });
      const checkedArrows = arrows.map((a, j) => {
        if (!isObj(a)) throw new Error(`${what} arrow ${j + 1} must be an object`);
        const arrow: NonNullable<ResultDrawing["arrows"]>[number] = {
          from: point(a.from, `${what} arrow ${j + 1} from`),
          to: point(a.to, `${what} arrow ${j + 1} to`),
        };
        if (a.fromElement !== undefined) arrow.fromElement = checkStr(a.fromElement, CAPS.value, `${what} arrow ${j + 1} fromElement`);
        if (a.toElement !== undefined) arrow.toElement = checkStr(a.toElement, CAPS.value, `${what} arrow ${j + 1} toElement`);
        return arrow;
      });
      return { kind: "mark", ...shape, strokes: checkedStrokes, arrows: checkedArrows };
    });
    return shapes.length ? shapes : undefined;
  },
  html: (v, _p, kit) => {
    if (!Array.isArray(v) || !v.length) return {};
    const end = (sel: string | undefined) => (sel ? `<code>${kit.esc(sel)}</code>` : "(nothing)");
    const figures = v
      .map((d) => {
        const img = d.image ? kit.image(d.image) : null;
        const arrows = Array.isArray(d.arrows) ? d.arrows.map((a) => `<br><span class="muted">${end(a.fromElement)} → ${end(a.toElement)}</span>`).join("") : "";
        return `<figure>${img ? `<img src="${img}" alt="">` : ""}<figcaption>${kit.esc(d.note || "(no note)")}${arrows}</figcaption></figure>`;
      })
      .join("");
    return { tail: `<p class="h">Drawings</p><div class="drawings">${figures}</div>` };
  },
} satisfies ResultField<"drawings">;

const scores = {
  name: "scores",
  carries: true,
  check: (raw) => {
    const rows = checkEntries(raw, "scores").map(([choice, row]) => {
      const cells = checkEntries(row, `scores ${choice}`).map(([criterion, v]) => {
        if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 10) throw new Error(`score ${choice} ${criterion} must be a whole number from 1 to 10`);
        return [checkStr(criterion, CAPS.label, "score criterion"), v] as const;
      });
      return [checkStr(choice, CAPS.label, "scored choice"), Object.fromEntries(cells)] as const;
    });
    return rows.length ? Object.fromEntries(rows) : undefined;
  },
  log: (v, p) => {
    const lines = scoreTable({ scores: v, labels: p.labels });
    return lines.length ? { table: { heading: "Scores", lines } } : {};
  },
  html: (v, p, kit) => {
    const table = scoreTable({ scores: v, labels: p.labels });
    if (!table.length) return {};
    const rows = table.filter((_, i) => i !== 1).map((r) => r.slice(2, -2).split(" | "));
    return {
      block: `<table class="scores"><thead><tr>${rows[0]!.map((h) => `<th>${kit.esc(h)}</th>`).join("")}</tr></thead><tbody>${rows
        .slice(1)
        .map((r) => `<tr>${r.map((c) => `<td>${kit.esc(c.replace(/\\\|/g, "|")).replace(/`([^`]+)`/g, "<code>$1</code>")}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>`,
    };
  },
} satisfies ResultField<"scores">;

const mixSeen = {
  name: "mixSeen",
  carries: false,
  check: (raw) => {
    if (raw === false) return undefined;
    if (raw !== true) throw new Error("mixSeen must be true or false");
    return true;
  },
  log: () => ({ item: "- **Combined:** seen in the screen before sending" }),
  html: () => ({ item: "<li><b>Combined:</b> seen in the screen before sending</li>" }),
} satisfies ResultField<"mixSeen">;

const edits = {
  name: "edits",
  carries: true,
  check: (raw) => {
    const list = checkList(raw, "edits").map((e, i): TextEdit => {
      if (!isObj(e)) throw new Error(`edit ${i + 1} must be an object`);
      const edit: TextEdit = {
        selector: checkStr(e.selector, CAPS.value, `edit ${i + 1} selector`),
        before: checkStr(e.before, CAPS.value, `edit ${i + 1} before`),
        after: checkStr(e.after, CAPS.value, `edit ${i + 1} after`),
      };
      if (e.choice !== undefined) edit.choice = checkStr(e.choice, CAPS.label, `edit ${i + 1} choice`);
      return edit;
    });
    return list.length ? list : undefined;
  },
  log: (v) => {
    const quote = (s: string) => `“${oneLine(s)}”`;
    const lines = v.map((e) => `- ${quote(e.before)} → ${quote(e.after)} (\`${e.selector}\`${e.choice ? `, option \`${e.choice}\`` : ""})`);
    return lines.length ? { table: { heading: "Edits", lines } } : {};
  },
  html: (v, _p, kit) => {
    if (!Array.isArray(v) || !v.length) return {};
    const rows = v
      .map((e) => `<li><s>${kit.esc(e.before)}</s> → <b>${kit.esc(e.after)}</b> <span class="muted">on <code>${kit.esc(e.selector)}</code>${e.choice ? ` in option <code>${kit.esc(e.choice)}</code>` : ""}</span></li>`)
      .join("");
    return { block: `<p class="h">Edits</p><ol>${rows}</ol>` };
  },
} satisfies ResultField<"edits">;

const TOKEN_NAME = /^--[A-Za-z0-9_-]{1,80}$/;
const TOKEN_VALUE = /^[^;{}<>\n\r]{1,200}$/;

const tokens = {
  name: "tokens",
  carries: true,
  check: (raw) => {
    const list = checkEntries(raw, "tokens").map(([name, value]) => {
      if (!TOKEN_NAME.test(name)) throw new Error(`token ${name.slice(0, 40)} must be a custom property name like --accent`);
      if (typeof value !== "string" || !TOKEN_VALUE.test(value)) throw new Error(`token ${name} must be one CSS value of at most 200 characters`);
      return [name, value] as const;
    });
    return list.length ? Object.fromEntries(list) : undefined;
  },
  log: (v) => {
    const list = Object.entries(v).map(([k, val]) => `\`${k}: ${val}\``);
    return list.length ? { item: `- **Tokens:** ${list.join(", ")}` } : {};
  },
  html: (v, _p, kit) => {
    const list = Object.entries(v).map(([k, val]) => `<code>${kit.esc(`${k}: ${val}`)}</code>`);
    return list.length ? { item: `<li><b>Tokens:</b> ${list.join(", ")}</li>` } : {};
  },
} satisfies ResultField<"tokens">;

const viewport = {
  name: "viewport",
  carries: false,
  check: (raw) => {
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 200 || raw > 4000) throw new Error("viewport must be a width in px from 200 to 4000");
    return raw;
  },
  log: (v) => ({ item: `- **Viewport:** ${v} px wide` }),
  html: (v) => ({ item: `<li><b>Viewport:</b> ${v} px wide</li>` }),
} satisfies ResultField<"viewport">;

const theme = {
  name: "theme",
  carries: false,
  check: (raw) => {
    if (raw === "light") return undefined;
    if (raw !== "dark") throw new Error("theme must be light or dark");
    return raw;
  },
  log: () => ({ item: "- **Theme:** dark" }),
  html: () => ({ item: "<li><b>Theme:</b> dark</li>" }),
} satisfies ResultField<"theme">;

const acceptedDefault = {
  name: "acceptedDefault",
  carries: false,
  check: (raw) => {
    if (raw === false) return undefined;
    if (raw !== true) throw new Error("acceptedDefault must be true or false");
    return true;
  },
  log: () => ({ item: "- **Accepted the recommendation** in one click (Accept recommended)" }),
  html: () => ({ item: "<li><b>Accepted the recommendation</b> in one click</li>" }),
} satisfies ResultField<"acceptedDefault">;

// No log or html of its own: the "Recommended" line names it (recommendationNote).
const confidence = {
  name: "confidence",
  carries: false,
  check: (raw) => {
    if (!(CONFIDENCE_LEVELS as readonly unknown[]).includes(raw)) throw new Error("confidence must be high, medium or low");
    return raw as Confidence;
  },
} satisfies ResultField<"confidence">;

/** Every optional field, in the order renderers list them. */
export const RESULT_FIELDS = [mix, mixSeen, verdict, drawings, scores, edits, tokens, viewport, theme, acceptedDefault, confidence] as const;

type AnyField = { [K in ResultFieldName]: ResultField<K> }[ResultFieldName];
const fields = RESULT_FIELDS as readonly AnyField[];

/** The fields put back on the next version of a screen. */
export type CarriedFieldName = Extract<(typeof RESULT_FIELDS)[number], { carries: true }>["name"];

/** Checks every optional field present in `raw`, in registry order; throws on the first bad one. */
export function checkResultFields(raw: Record<string, unknown>): ResultFieldValues {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (raw[f.name] === undefined) continue;
    const v = f.check(raw[f.name]);
    if (v !== undefined) out[f.name] = v;
  }
  return out as ResultFieldValues;
}

/** The fields of `v` that carry over to the next version. */
export function carriedFields(v: ResultFieldValues): Pick<ResultFieldValues, CarriedFieldName> {
  const out: Record<string, unknown> = {};
  for (const f of fields) if (f.carries && v[f.name] !== undefined) out[f.name] = v[f.name];
  return out as Pick<ResultFieldValues, CarriedFieldName>;
}

type AnyView = { names?: (v: unknown) => string[]; summary?: { slot: "pick" | "end"; text: (v: unknown, label: (choice: string) => string) => string } };
const views = Object.entries(FIELD_VIEWS) as [ResultFieldName, AnyView][];

/** Choice values the optional fields name (mixed-in options, scored options, edited ones). */
export function namedChoices(v: ResultFieldValues): string[] {
  return views.flatMap(([name, view]) => (v[name] === undefined || !view.names ? [] : view.names(v[name])));
}

/** Footer summary parts of the optional fields in `slot`. */
export function summaryParts(v: Partial<Record<ResultFieldName, unknown>>, slot: "pick" | "end", label: (choice: string) => string): string[] {
  return views.flatMap(([name, view]) => {
    const x = v[name];
    if (x === undefined || x === null || view.summary?.slot !== slot) return [];
    const t = view.summary.text(x, label);
    return t ? [t] : [];
  });
}

type Present = { field: AnyField; value: unknown };
const present = (v: Partial<Record<ResultFieldName, unknown>>): Present[] =>
  fields.flatMap((field) => (v[field.name] === undefined || v[field.name] === null ? [] : [{ field, value: v[field.name] }]));

/** decisions.md and decision record lines of the optional fields of a logged pick. */
export function logParts(p: Partial<Record<ResultFieldName, unknown>> & PickNames, opts: { record?: boolean } = {}): { items: string[]; tables: { heading: string; lines: string[] }[] } {
  const items: string[] = [];
  const tables: { heading: string; lines: string[] }[] = [];
  for (const { field, value } of present(p)) {
    if (!field.log) continue;
    const out = (field.log as (v: unknown, p: PickNames) => ReturnType<NonNullable<AnyField["log"]>>)(value, { labels: p.labels });
    if (out.item && !(opts.record && field.inRecord === false)) items.push(out.item);
    if (out.table) tables.push(out.table);
  }
  return { items, tables };
}

/** HTML export parts of the optional fields of a logged pick. */
export function htmlParts(p: Partial<Record<ResultFieldName, unknown>> & PickNames, kit: HtmlKit): { items: string[]; blocks: string[]; tails: string[] } {
  const out = { items: [] as string[], blocks: [] as string[], tails: [] as string[] };
  for (const { field, value } of present(p)) {
    if (!field.html) continue;
    const h = (field.html as (v: unknown, p: PickNames, kit: HtmlKit) => ReturnType<NonNullable<AnyField["html"]>>)(value, { labels: p.labels }, kit);
    if (h.item) out.items.push(h.item);
    if (h.block) out.blocks.push(h.block);
    if (h.tail) out.tails.push(h.tail);
  }
  return out;
}
