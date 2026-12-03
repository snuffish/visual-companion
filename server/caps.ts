import { CAPS, type ScreenResult } from "./protocol.js";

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
      return { selector: str(c.selector, CAPS.value, `comment ${i + 1} selector`), note: str(c.note, CAPS.value, `comment ${i + 1} note`) };
    });
    const message = raw.message === undefined ? "" : str(raw.message, CAPS.message, "message");
    return { ok: true, value: { choices, fields, ranks, sliders, comments, message } };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Chat text from the composer. */
export function checkMessage(raw: unknown): Checked<string> {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "message is empty" };
  if (raw.length > CAPS.message) return { ok: false, error: `message is longer than ${CAPS.message} characters` };
  return { ok: true, value: raw };
}
