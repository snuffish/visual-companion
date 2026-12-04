import type { ScreenResult } from "../../shared/protocol.js";

type Comment = ScreenResult["comments"][number];
type Drawing = NonNullable<ScreenResult["drawings"]>[number] & { image?: string };

/**
 * The chat message the compare view's Send becomes: both screens by name, the note, each comment on
 * the newer screen with the element it is pinned to, and each drawn box with the elements it covers;
 * crops follow as images, in order, for the boxes that have `image` set.
 */
export function compareNotesText(before: string, after: string, comments: Comment[], drawings: Drawing[], message: string, cropError?: string): string {
  const out = [`The user compared screen \`${after}\` (newer) with \`${before}\` and sent notes on \`${after}\`:`, ""];
  if (message) out.push(message, "");
  let n = 0;
  for (const c of comments) out.push(`${++n}. Comment on \`${c.selector}\`${c.choice ? ` (option ${c.choice})` : ""}: ${JSON.stringify(c.note)}`);
  let img = 0;
  for (const d of drawings) {
    const shape = d.kind === "mark" ? "Marked" : "Boxed";
    const covers = d.elements.length ? `; covers ${d.elements.map((e) => `\`${e}\``).join(", ")}` : "";
    out.push(`${++n}. ${shape} an area ${Math.round(d.w)}×${Math.round(d.h)} px at (${Math.round(d.x)}, ${Math.round(d.y)})${d.note ? `: ${JSON.stringify(d.note)}` : ""}${covers}${d.image ? `; image ${++img} below` : ""}`);
    for (const a of d.arrows ?? []) if (a.fromElement || a.toElement) out.push(`   - arrow: \`${a.fromElement ?? "?"}\` → \`${a.toElement ?? "?"}\``);
  }
  if (cropError) out.push("", `(The drawn areas could not be cropped: ${cropError}.)`);
  out.push("", `These are notes on a screen you showed, not an answer to it: when they call for changes, show a new version of it (show_screen with \`replaces: "${after}"\`).`);
  return out.join("\n");
}
