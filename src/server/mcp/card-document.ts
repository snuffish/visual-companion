import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The card's `ui://` resource without its build hash (MCP Apps, spec 2026-01-26). Cards shown before the hash point here. */
export const CARD_URI = "ui://vc/card";

/**
 * The `ui://` resource a `show_card` names: CARD_URI and a hash of the card document. Claude desktop keeps
 * a resource by its URI until the app restarts, even when the server restarts (real-session-checks-e2-spike.md,
 * Check 2), so a rebuilt card needs a new URI to reach it.
 */
export function cardUri(cardHtml: string): string {
  return `${CARD_URI}/${createHash("sha256").update(cardHtml).digest("hex").slice(0, 12)}`;
}
/** The MIME type the spec requires of an MCP App resource. */
export const MCP_APP_MIME = "text/html;profile=mcp-app";

export type CardParts = { frameCss: string; runtimeJs: string; viewJs: string; viewCss: string };

/** Reads the built runtime and View from dist/runtime (`npm run build`). */
export function readCardParts(runtimeDist: string): CardParts {
  const read = (f: string) => readFileSync(join(runtimeDist, f), "utf8");
  return { frameCss: read("frame.css"), runtimeJs: read("runtime.js"), viewJs: read("mcp-app.js"), viewCss: read("mcp-app.css") };
}

const inline = (js: string) => js.replace(/<\/script/gi, "<\\/script");

/**
 * vc's screen runtime with its auto-start turned off. The bundle's only use of `window` is its guard
 * (`window.parent !== window`, src/runtime/index.ts): a stand-in whose parent is itself skips it, and
 * the IIFE's exports (`install`, ...) land on `window.__vcRuntime` for the View to call.
 */
export function runtimeWithoutAutostart(runtimeJs: string): string {
  return `var __vcStub = {}; __vcStub.parent = __vcStub;\nwindow.__vcRuntime = (function (window) {\n${runtimeJs}\n;return vcRuntime;\n})(__vcStub);`;
}

/** A CSP source for one inline script: the hash of its text exactly as it sits between the tags. */
const scriptHash = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

/**
 * The card resource: one fixed shell for every card. The card's own html is not in it; the host hands
 * it to the View as tool input. No network: the host's default CSP (no `ui.csp`) is all it needs.
 * The shell adds a CSP of its own on top of the host's: only its two scripts run (by hash), so a
 * handler or script in a card's html (`<img onerror>`) never does, whatever the host allows.
 */
export function cardDocument(p: CardParts): string {
  const runtime = inline(runtimeWithoutAutostart(p.runtimeJs));
  const view = inline(p.viewJs);
  const csp = `default-src 'none'; script-src ${scriptHash(runtime)} ${scriptHash(view)}; style-src 'unsafe-inline'; img-src data: blob:; font-src data:`;
  return [
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="color-scheme" content="light">`,
    `<style>${p.frameCss}</style><style>${p.viewCss}</style></head><body>`,
    `<main id="vc-screen"></main>`,
    `<script>${runtime}</script>`,
    `<script>${view}</script>`,
    `</body></html>`,
  ].join("\n");
}
