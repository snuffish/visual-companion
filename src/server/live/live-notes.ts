import type { LiveAnnotation, LiveDrawing, LiveElement } from "../../shared/live-protocol.js";

/** Drawn areas cropped per Send: each is an image block in the chat message. */
export const LIVE_MAX_CROPS = 8;

const quote = (s: string) => JSON.stringify(s);

function element(e: LiveElement, indent: string): string[] {
  const styles = Object.entries(e.styles)
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
  const source = e.source ? `${e.source.file}${e.source.line ? `:${e.source.line}` : ""}${e.source.line && e.source.column ? `:${e.source.column}` : ""} (from ${e.source.via})` : "none on the page";
  return [
    `${indent}- selector: \`${e.selector}\``,
    `${indent}- text: ${e.text ? quote(e.text) : "(none)"}`,
    `${indent}- source hint: ${source}`,
    ...(styles ? [`${indent}- styles: ${styles}`] : []),
    `${indent}- html:`,
    "",
    `${indent}  \`\`\`html`,
    ...e.html.split("\n").map((l) => `${indent}  ${l}`),
    `${indent}  \`\`\``,
    "",
  ];
}

const area = (d: LiveDrawing) => `${Math.round(d.w)}×${Math.round(d.h)} px at (${Math.round(d.x)}, ${Math.round(d.y)}), drawn ${Math.round(d.width)} px wide`;

/**
 * The chat message the Live pane's Send becomes: the note, then each annotation with the page it is on,
 * the element (selector, text, source hint, styles, an HTML excerpt) and, for a drawing, which image
 * below shows it. `urls` are the app's own URLs; `images[i]` is the image number of annotation i, if any.
 */
export function liveNotesText(origin: string, items: LiveAnnotation[], message: string, images: (number | null)[], cropError?: string): string {
  const out = [`The user sent notes from the Live pane, on their running app at ${origin}:`, ""];
  if (message.trim()) out.push(message.trim(), "");
  items.forEach((a, i) => {
    const n = `${i + 1}.`;
    const note = a.note.trim() ? `: ${quote(a.note.trim())}` : "";
    if (a.kind === "comment") out.push(`${n} Comment on ${a.url}${note}`, ...element(a.element, "   "));
    else if (a.kind === "pick") out.push(`${n} Picked on ${a.url}${note}`, ...element(a.element, "   "));
    else {
      const img = images[i];
      const shape = a.drawing.kind === "mark" ? "Marked (pen or arrows)" : "Boxed";
      out.push(`${n} ${shape} an area on ${a.url}${note}`, `   - area: ${area(a.drawing)}${img ? `; image ${img} below` : ""}`);
      for (const arrow of a.drawing.arrows ?? []) if (arrow.fromElement || arrow.toElement) out.push(`   - arrow: \`${arrow.fromElement ?? "?"}\` → \`${arrow.toElement ?? "?"}\``);
      if (a.elements.length) {
        out.push("   - elements in it:");
        for (const e of a.elements) out.push(...element(e, "     "));
      } else out.push("");
    }
  });
  if (cropError) out.push(`(The drawn areas could not be cropped: ${cropError}.)`, "");
  out.push(
    "Find each element's code from its source hint, or by searching for its text and selector; say which file you will change before you edit it. The images are crops of a fresh load of the page, so they may not show state the user had changed.",
  );
  return out.join("\n");
}
