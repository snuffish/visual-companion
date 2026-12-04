import { CAPS, IMAGE_TYPES, type ImageInput, type ScreenResult } from "./protocol.js";

/** Most boxes one screen result may carry; the runtime stops at the same number. */
export const MAX_DRAWINGS = 10;
/** Most points in one pen stroke, after the runtime simplified it. */
export const MAX_STROKE_POINTS = 200;
/** Most strokes plus arrows in one mark. */
export const MAX_MARK_PARTS = 12;

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function str(v: unknown, max: number, what: string): string {
  if (typeof v !== "string") throw new Error(`${what} must be text`);
  if (v.length > max) throw new Error(`${what} is longer than ${max} characters`);
  return v;
}

function entries(v: unknown, what: string): [string, unknown][] {
  if (v === undefined) return [];
  if (!isObj(v)) throw new Error(`${what} must be an object`);
  const list = Object.entries(v);
  if (list.length > CAPS.entries) throw new Error(`${what} has more than ${CAPS.entries} entries`);
  return list;
}

function list(v: unknown, what: string): unknown[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`${what} must be a list`);
  if (v.length > CAPS.entries) throw new Error(`${what} has more than ${CAPS.entries} entries`);
  return v;
}

/**
 * Validates a screen result from the browser. Oversize input is rejected, not cut,
 * so Claude never acts on a silently shortened answer. Caps: server.cjs:475-481.
 */
export function checkScreenResult(raw: unknown): Checked<ScreenResult> {
  try {
    if (!isObj(raw)) throw new Error("result must be an object");
    const choices = list(raw.choices, "choices").map((c, i) => str(c, CAPS.label, `choice ${i + 1}`));
    const fields = Object.fromEntries(
      entries(raw.fields, "fields").map(([k, v]) => [str(k, CAPS.label, "field name"), str(v, CAPS.value, `field ${k}`)]),
    );
    const ranks = Object.fromEntries(
      entries(raw.ranks, "ranks").map(([k, v]) => [
        str(k, CAPS.label, "rank name"),
        list(v, `rank ${k}`).map((x) => str(x, CAPS.label, `rank ${k} item`)),
      ]),
    );
    const sliders = Object.fromEntries(
      entries(raw.sliders, "sliders").map(([k, v]) => {
        if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`slider ${k} must be a number`);
        return [str(k, CAPS.label, "slider name"), v];
      }),
    );
    const comments = list(raw.comments, "comments").map((c, i) => {
      if (!isObj(c)) throw new Error(`comment ${i + 1} must be an object`);
      const comment: ScreenResult["comments"][number] = { selector: str(c.selector, CAPS.value, `comment ${i + 1} selector`), note: str(c.note, CAPS.value, `comment ${i + 1} note`) };
      if (c.carried !== undefined) {
        if (typeof c.carried !== "boolean") throw new Error(`comment ${i + 1} carried must be true or false`);
        if (c.carried) comment.carried = true;
      }
      if (c.choice !== undefined) comment.choice = str(c.choice, CAPS.label, `comment ${i + 1} choice`);
      if (c.part !== undefined) comment.part = str(c.part, CAPS.label, `comment ${i + 1} part`);
      return comment;
    });
    const message = raw.message === undefined ? "" : str(raw.message, CAPS.message, "message");
    const value: ScreenResult = { choices, fields, ranks, sliders, comments, message };
    if (raw.drawings !== undefined) {
      const drawings = list(raw.drawings, "drawings");
      if (drawings.length > MAX_DRAWINGS) throw new Error(`at most ${MAX_DRAWINGS} drawings`);
      const px = (v: unknown, what: string, max = 100_000) => {
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) throw new Error(`${what} must be a number from 0 to ${max}`);
        return Math.round(v);
      };
      const point = (v: unknown, what: string): [number, number] => {
        if (!Array.isArray(v) || v.length !== 2) throw new Error(`${what} must be an [x, y] pair`);
        return [px(v[0], `${what} x`), px(v[1], `${what} y`)];
      };
      const shapes = drawings.map((d, i) => {
        if (!isObj(d)) throw new Error(`drawing ${i + 1} must be an object`);
        const what = `drawing ${i + 1}`;
        const shape: NonNullable<ScreenResult["drawings"]>[number] = {
          x: px(d.x, `${what} x`),
          y: px(d.y, `${what} y`),
          w: px(d.w, `${what} w`, 10_000),
          h: px(d.h, `${what} h`, 10_000),
          width: px(d.width, `${what} width`, 4000),
          note: str(d.note, CAPS.value, `${what} note`),
          elements: list(d.elements, `${what} elements`).slice(0, 10).map((e, j) => str(e, CAPS.value, `${what} element ${j + 1}`)),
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
          const arrow: NonNullable<NonNullable<ScreenResult["drawings"]>[number]["arrows"]>[number] = {
            from: point(a.from, `${what} arrow ${j + 1} from`),
            to: point(a.to, `${what} arrow ${j + 1} to`),
          };
          if (a.fromElement !== undefined) arrow.fromElement = str(a.fromElement, CAPS.value, `${what} arrow ${j + 1} fromElement`);
          if (a.toElement !== undefined) arrow.toElement = str(a.toElement, CAPS.value, `${what} arrow ${j + 1} toElement`);
          return arrow;
        });
        return { kind: "mark" as const, ...shape, strokes: checkedStrokes, arrows: checkedArrows };
      });
      if (shapes.length) value.drawings = shapes;
    }
    if (raw.scores !== undefined) {
      const scores = entries(raw.scores, "scores").map(([choice, row]) => {
        const cells = entries(row, `scores ${choice}`).map(([criterion, v]) => {
          if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 10) throw new Error(`score ${choice} ${criterion} must be a whole number from 1 to 10`);
          return [str(criterion, CAPS.label, "score criterion"), v] as const;
        });
        return [str(choice, CAPS.label, "scored choice"), Object.fromEntries(cells)] as const;
      });
      if (scores.length) value.scores = Object.fromEntries(scores);
    }
    if (raw.verdict !== undefined && raw.verdict !== "decide") {
      if (raw.verdict !== "defer" && raw.verdict !== "delegate") throw new Error("verdict must be decide, defer or delegate");
      value.verdict = raw.verdict;
    }
    if (raw.mix !== undefined) {
      const mix = entries(raw.mix, "mix").map(([k, v]) => [str(k, CAPS.label, "mix part"), str(v, CAPS.label, `mix ${k}`)] as const);
      if (mix.length) value.mix = Object.fromEntries(mix);
    }
    if (raw.recommended !== undefined) value.recommended = list(raw.recommended, "recommended").map((r, i) => str(r, CAPS.label, `recommended ${i + 1}`));
    if (raw.labels !== undefined) {
      // A title only for a choice the result names: picked or recommended.
      const known = new Set([...choices, ...(value.recommended ?? []), ...Object.values(value.mix ?? {}), ...comments.flatMap((c) => (c.choice ? [c.choice] : [])), ...Object.keys(value.scores ?? {})]);
      value.labels = Object.fromEntries(
        entries(raw.labels, "labels").map(([k, v]) => {
          if (!known.has(k)) throw new Error(`label ${k} is not a choice the result names`);
          return [k, str(v, CAPS.label, `label ${k}`)];
        }),
      );
    }
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Pasted images from the composer: known types, valid base64, within the per-image and total caps. */
export function checkImages(raw: unknown): Checked<ImageInput[]> {
  if (raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "images must be a list" };
  if (raw.length > CAPS.images) return { ok: false, error: `at most ${CAPS.images} images per message` };
  let total = 0;
  const out: ImageInput[] = [];
  for (const [i, img] of raw.entries()) {
    if (!isObj(img) || typeof img.mimeType !== "string" || typeof img.data !== "string") return { ok: false, error: `image ${i + 1} is malformed` };
    if (!(IMAGE_TYPES as readonly string[]).includes(img.mimeType)) return { ok: false, error: `image ${i + 1} must be PNG, JPEG, GIF or WebP` };
    if (img.data.length > CAPS.imageChars) return { ok: false, error: `image ${i + 1} is too large` };
    if (!BASE64.test(img.data)) return { ok: false, error: `image ${i + 1} is not valid base64` };
    total += img.data.length;
    out.push({ mimeType: img.mimeType, data: img.data });
  }
  if (total > CAPS.imagesTotalChars) return { ok: false, error: "the images are too large together" };
  return { ok: true, value: out };
}

/** Chat text from the composer. Empty text is fine when the message carries images. */
export function checkMessage(raw: unknown, hasImages = false): Checked<string> {
  if (hasImages && (raw === undefined || raw === "")) return { ok: true, value: "" };
  if (typeof raw !== "string" || (!raw.trim() && !hasImages)) return { ok: false, error: "message is empty" };
  if (raw.length > CAPS.message) return { ok: false, error: `message is longer than ${CAPS.message} characters` };
  return { ok: true, value: raw };
}
