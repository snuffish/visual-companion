/**
 * FNV-1a of a card's html. The MCP App View sends it with `submit_card`, so the `vc mcp` server finds
 * the `show_card` call the answer belongs to without an id having to reach the View.
 */
export function cardHash(html: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < html.length; i++) {
    h ^= html.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
