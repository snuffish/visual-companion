// Design tokens, theme and viewport: what the pane's view controls change in the frame.
//
// Claude declares tokens as custom properties in <style data-tokens>, each with a hint comment:
//   :root { --accent: #2b6cb0; /* color */ --radius: 6px; /* length */ --font: system-ui; /* font */ }
// The pane lists them and sets new values live; the result carries the ones the user changed.

import type { TokenInfo, TokenKind } from "../shared/frame-protocol";
import { isRecord, type RuntimeCtx } from "./dom";

/** Most tokens a screen offers; the server checks the same number of changes (CAPS.entries). */
export const MAX_TOKENS = 50;
const TOKEN_NAME = /^--[A-Za-z0-9_-]{1,80}$/;
/** A token value: one CSS value, no declarations or blocks smuggled in. */
export const TOKEN_VALUE = /^[^;{}<>\n\r]{1,200}$/;

const KINDS: readonly TokenKind[] = ["color", "length", "font", "text"];

function guessKind(value: string): TokenKind {
  if (/^(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|oklch\(|oklab\()/i.test(value)) return "color";
  if (/^-?[\d.]+(px|rem|em|%|vh|vw|ch)?$/.test(value)) return "length";
  return "text";
}

/** The tokens in the screen's <style data-tokens> blocks, in order, first declaration of a name wins. */
export function parseTokens(css: string): { name: string; value: string; kind: TokenKind }[] {
  const out = new Map<string, { name: string; value: string; kind: TokenKind }>();
  const decl = /(--[A-Za-z0-9_-]+)\s*:\s*([^;{}]+?)\s*;[ \t]*(?:\/\*\s*([a-z]+)\s*\*\/)?/g;
  for (const m of css.matchAll(decl)) {
    const [, name, value, hint] = m as unknown as [string, string, string, string | undefined];
    if (out.has(name) || !TOKEN_NAME.test(name) || !TOKEN_VALUE.test(value)) continue;
    const kind = hint && (KINDS as readonly string[]).includes(hint) ? (hint as TokenKind) : guessKind(value);
    out.set(name, { name, value, kind });
  }
  return [...out.values()].slice(0, MAX_TOKENS);
}

export type ViewHandle = {
  tokens: () => TokenInfo[];
  /** null puts the token back to the screen's value. Returns false for an unknown token or a bad value. */
  setToken: (name: string, value: string | null) => boolean;
  /** Tokens the user changed: name → value, or undefined. */
  changed: () => Record<string, string> | undefined;
  /** The pane's viewport preset (null: fit the pane) and theme. */
  setView: (width: number | null, dark: boolean) => void;
  viewport: () => number | undefined;
  theme: () => "dark" | undefined;
  apply: (raw: Record<string, unknown>) => void;
  postTokens: () => void;
};

export function installView(ctx: RuntimeCtx): ViewHandle {
  const { doc, post, report } = ctx;
  const css = Array.from(doc.querySelectorAll("style[data-tokens]"))
    .map((s) => s.textContent ?? "")
    .join("\n");
  const declared = parseTokens(css);
  const set = new Map<string, string>();
  let width: number | null = null;
  let dark = false;

  const tokens = (): TokenInfo[] => declared.map((t) => ({ name: t.name, kind: t.kind, initial: t.value, value: set.get(t.name) ?? t.value }));
  const postTokens = () => {
    if (declared.length) post({ vc: "screen", type: "tokens", tokens: tokens() });
  };

  const put = (name: string, value: string | null) => {
    const t = declared.find((d) => d.name === name);
    if (!t || (value !== null && !TOKEN_VALUE.test(value))) return false;
    if (value === null || value === t.value) {
      set.delete(name);
      doc.documentElement.style.removeProperty(name);
    } else {
      set.set(name, value);
      doc.documentElement.style.setProperty(name, value);
    }
    return true;
  };

  const setToken = (name: string, value: string | null) => {
    if (!put(name, value)) return false;
    postTokens();
    report();
    return true;
  };

  const changed = () => (set.size ? Object.fromEntries(set) : undefined);

  const setView = (w: number | null, d: boolean) => {
    width = typeof w === "number" && Number.isFinite(w) && w > 0 ? Math.round(w) : null;
    dark = d;
    doc.documentElement.classList.toggle("vc-theme-dark", dark);
    report();
  };

  const apply = (raw: Record<string, unknown>) => {
    for (const name of [...set.keys()]) put(name, null);
    const t = isRecord(raw.tokens) ? raw.tokens : {};
    for (const [name, value] of Object.entries(t)) if (typeof value === "string") put(name, value);
    postTokens();
  };

  postTokens();
  return { tokens, setToken, changed, setView, viewport: () => width ?? undefined, theme: () => (dark ? "dark" : undefined), apply, postTokens };
}
