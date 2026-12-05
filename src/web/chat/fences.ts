/** A line that opens or closes a fenced block: three or more backticks, then an optional language. */
const FENCE = /^ {0,3}(`{3,})\s*([^`\s]*)[^`]*$/;

/** True when the text ends inside a ``` block that is not closed yet, so Enter should add a line. */
export function insideOpenFence(textBeforeCaret: string): boolean {
  let open: number | null = null;
  for (const line of textBeforeCaret.split("\n")) {
    const m = FENCE.exec(line);
    if (!m) continue;
    const ticks = m[1]!.length;
    if (open === null) open = ticks;
    else if (ticks >= open && !m[2]) open = null;
  }
  return open !== null;
}

export type Segment = { kind: "text"; text: string } | { kind: "code"; lang: string | null; code: string };

/**
 * A user message split into plain text and ``` blocks. A block left open runs to the end, as in
 * Markdown. The fence lines themselves are dropped; the line break after a block is too.
 */
export function splitFences(text: string): Segment[] {
  const out: Segment[] = [];
  const lines = text.split("\n");
  let plain: string[] = [];
  let code: { ticks: number; lang: string | null; lines: string[] } | null = null;
  const flushPlain = () => {
    if (plain.length) out.push({ kind: "text", text: plain.join("\n") });
    plain = [];
  };
  for (const line of lines) {
    const m = FENCE.exec(line);
    if (code) {
      if (m && m[1]!.length >= code.ticks && !m[2]) {
        out.push({ kind: "code", lang: code.lang, code: code.lines.join("\n") });
        code = null;
      } else code.lines.push(line);
    } else if (m) {
      flushPlain();
      code = { ticks: m[1]!.length, lang: m[2] || null, lines: [] };
    } else plain.push(line);
  }
  if (code) out.push({ kind: "code", lang: code.lang, code: code.lines.join("\n") });
  flushPlain();
  return out;
}
