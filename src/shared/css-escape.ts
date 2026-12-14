/** The DOM's `CSS` namespace; read through globalThis because the server's config has no DOM types. */
const css = (globalThis as { CSS?: { escape?: (s: string) => string } }).CSS;

/**
 * `CSS.escape`, with a fallback for DOMs that lack it (jsdom): safe both as an identifier and
 * inside a quoted attribute value, so an id with `"` or `]` cannot break a `querySelector`.
 */
export const cssEscape = (s: string): string => (css?.escape ? css.escape(s) : s.replace(/[^\w-]/g, "\\$&"));
