import type { LiveAnnotation, LiveDrawing, LiveElement } from "../../shared/live-protocol.js";
import type { ImageInput, ScreenResult } from "../../shared/protocol.js";
import { croppedDrawings, croppedImages, notCropped, type CroppedDrawings, type DrawingShape } from "./drawings.js";
import type { ScreenOutcome } from "./show-screen.js";

/**
 * What the user's answer to a screen brings to Claude, built once for every way it gets there: the
 * `show_screen` tool result, a chat message (`wait: false`, or a screen brought back after a restart)
 * and the files `vc show` writes. The rules live here: pen strokes stay out of the JSON (the crop shows
 * them), arrows and elements stay in, the crops come after the JSON and the pasted images last.
 */
export type SentAnswer = Extract<ScreenOutcome, { status: "sent" }>;

/** Crops the drawn boxes out of a screenshot of the screen; without one the boxes come back as text only. */
export type CropFn = (file: string, shapes: DrawingShape[]) => Promise<CroppedDrawings>;

export type AnswerContent = {
  file: string;
  /** The result as Claude reads it: strokes out, each shape's crop path set where a crop was made. */
  result: SentAnswer["result"];
  /** Where the combined markup of a mixed pick was saved. */
  combined?: string;
  /** Why no crops were made, when a crop was asked for and failed. */
  drawingImages?: string;
  /** Base64 PNGs, one per drawn box that got a crop, in drawing order. */
  crops: string[];
  /** What the user pasted with Send. */
  pasted: ImageInput[];
};

const withoutStrokes = (list: DrawingShape[]) => list.map(({ strokes: _strokes, ...d }) => d);

/** Whether `answerContent` has a crop to wait for: a drawn box and something to crop it with. */
export const needsCrop = (o: SentAnswer, crop?: CropFn): boolean => Boolean(crop && o.result.drawings?.length);

/** The content with an already made crop (or none): no waiting, so a route with nothing to crop answers at once. */
export function composeAnswer(o: SentAnswer, cropped?: CroppedDrawings): AnswerContent {
  const shapes = o.result.drawings;
  const result = shapes?.length ? { ...o.result, drawings: withoutStrokes(cropped ? croppedDrawings(cropped) : shapes) } : o.result;
  return {
    file: o.file,
    result,
    ...(o.combined ? { combined: o.combined } : {}),
    ...(cropped?.error ? { drawingImages: `not made: ${cropped.error}` } : {}),
    crops: cropped ? croppedImages(cropped) : [],
    pasted: o.images ?? [],
  };
}

/** The content of an answer, cropping its drawn boxes first. A failed crop is named in the content, never thrown. */
export async function answerContent(o: SentAnswer, crop?: CropFn): Promise<AnswerContent> {
  const shapes = o.result.drawings;
  if (!shapes?.length || !crop) return composeAnswer(o);
  // Promise.resolve().then: a crop function that throws before it returns a promise is a failed crop too.
  return composeAnswer(o, await Promise.resolve().then(() => crop(o.file, shapes)).catch((e: Error): CroppedDrawings => notCropped(shapes, e.message)));
}

/** The line a drawing's arrow gets in a note to Claude: which element it runs from and to. Empty for an arrow that names none. */
function arrowLines(arrows: NonNullable<DrawingShape["arrows"]> | undefined, indent: string): string[] {
  return (arrows ?? []).filter((a) => a.fromElement || a.toElement).map((a) => `${indent}- arrow: \`${a.fromElement ?? "?"}\` → \`${a.toElement ?? "?"}\``);
}

/** `show_screen`'s tool result: the outcome as JSON, then the crops, then the pasted images. */
export function toToolResult(c: AnswerContent) {
  const body = { status: "sent", file: c.file, result: c.result, ...(c.combined ? { combined: c.combined } : {}), ...(c.pasted.length ? { pastedImages: c.pasted.length } : {}), ...(c.drawingImages ? { drawingImages: c.drawingImages } : {}) };
  return [
    { type: "text" as const, text: JSON.stringify(body) },
    ...c.crops.map((data) => ({ type: "image" as const, data, mimeType: "image/png" })),
    ...c.pasted.map((i) => ({ type: "image" as const, data: i.data, mimeType: i.mimeType })),
  ];
}

/** The tool result for any outcome: a closed or still-open screen is its JSON alone. */
export async function outcomeToolResult(o: ScreenOutcome, crop?: CropFn) {
  if (o.status !== "sent") return [{ type: "text" as const, text: JSON.stringify(o) }];
  return toToolResult(await answerContent(o, crop));
}

/** Where an answer without a waiting tool call comes from: the lead-in of its chat message. */
export type MessageKind = "detached" | "restored";

const LEAD_IN: Record<MessageKind, (file: string) => string> = {
  detached: (file) => `The user answered screen \`${file}\`, which you showed with \`wait: false\`:`,
  restored: (file) => `The user answered screen \`${file}\`. It was shown before vc stopped, so the answer comes as this message instead of a show_screen result:`,
};

/** The chat message for an answer, and the images that go with it: the crops, then what the user pasted. */
export function toMessage(kind: MessageKind, c: AnswerContent): { text: string; images: ImageInput[] } {
  const extra = c.combined || c.drawingImages;
  const payload = extra ? { result: c.result, ...(c.combined ? { combined: c.combined } : {}), ...(c.drawingImages ? { drawingImages: c.drawingImages } : {}) } : c.result;
  const text = [LEAD_IN[kind](c.file), "", "```json", JSON.stringify(payload, null, 2), "```"].join("\n");
  return { text, images: [...c.crops.map((data) => ({ mimeType: "image/png", data })), ...c.pasted] };
}

/** What `vc show` returns: the outcome with crops named in the JSON and the pasted images written as files. */
export function toCliFiles(c: AnswerContent, writePasted: (images: ImageInput[]) => string[]) {
  const pastedImages = writePasted(c.pasted);
  return {
    status: "sent" as const,
    file: c.file,
    result: c.result,
    ...(c.combined ? { combined: c.combined } : {}),
    ...(c.drawingImages ? { drawingImages: c.drawingImages } : {}),
    ...(pastedImages.length ? { pastedImages } : {}),
  };
}

/**
 * Notes that answer no screen, sent the way a `wait: false` answer goes: from the compare view (comments and
 * drawn boxes on the newer screen) or from the Live pane (notes on the user's running app). `crops` are the
 * drawn areas' PNGs in the order the text numbers them; `pasted` follows them.
 */
export type Notes =
  | { kind: "compare-notes"; before: string; after: string; comments: ScreenResult["comments"]; drawings: (DrawingShape & { image?: string })[]; message: string; cropError?: string; crops: string[]; pasted: ImageInput[] }
  | { kind: "live-notes"; origin: string; items: LiveAnnotation[]; message: string; imageOf: (number | null)[]; cropError?: string; crops: string[]; pasted: ImageInput[] };

/** The chat message for notes, and the images that go with it: the crops, then what the user pasted. */
export function notesMessage(n: Notes): { text: string; images: ImageInput[] } {
  return { text: n.kind === "compare-notes" ? compareNotesText(n) : liveNotesText(n), images: [...n.crops.map((data) => ({ mimeType: "image/png", data })), ...n.pasted] };
}

/** Both screens by name, the note, each comment with the element it is pinned to, each drawn box with the elements it covers. */
function compareNotesText({ before, after, comments, drawings, message, cropError }: Extract<Notes, { kind: "compare-notes" }>): string {
  const out = [`The user compared screen \`${after}\` (newer) with \`${before}\` and sent notes on \`${after}\`:`, ""];
  if (message) out.push(message, "");
  let n = 0;
  for (const c of comments) out.push(`${++n}. Comment on \`${c.selector}\`${c.choice ? ` (option ${c.choice})` : ""}: ${JSON.stringify(c.note)}`);
  let img = 0;
  for (const d of drawings) {
    const shape = d.kind === "mark" ? "Marked" : "Boxed";
    const covers = d.elements.length ? `; covers ${d.elements.map((e) => `\`${e}\``).join(", ")}` : "";
    out.push(`${++n}. ${shape} an area ${Math.round(d.w)}×${Math.round(d.h)} px at (${Math.round(d.x)}, ${Math.round(d.y)})${d.note ? `: ${JSON.stringify(d.note)}` : ""}${covers}${d.image ? `; image ${++img} below` : ""}`);
    out.push(...arrowLines(d.arrows, "   "));
  }
  if (cropError) out.push("", `(The drawn areas could not be cropped: ${cropError}.)`);
  out.push("", `These are notes on a screen you showed, not an answer to it: when they call for changes, show a new version of it (show_screen with \`replaces: "${after}"\`).`);
  return out.join("\n");
}

const quote = (s: string) => JSON.stringify(s);

function liveElement(e: LiveElement, indent: string): string[] {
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

const liveArea = (d: LiveDrawing) => `${Math.round(d.w)}×${Math.round(d.h)} px at (${Math.round(d.x)}, ${Math.round(d.y)}), drawn ${Math.round(d.width)} px wide`;

/**
 * The note, then each annotation with the page it is on, the element (selector, text, source hint, styles, an
 * HTML excerpt) and, for a drawing, which image below shows it: `imageOf[i]` is the image number of annotation i.
 */
function liveNotesText({ origin, items, message, imageOf, cropError }: Extract<Notes, { kind: "live-notes" }>): string {
  const out = [`The user sent notes from the Live pane, on their running app at ${origin}:`, ""];
  if (message.trim()) out.push(message.trim(), "");
  items.forEach((a, i) => {
    const n = `${i + 1}.`;
    const note = a.note.trim() ? `: ${quote(a.note.trim())}` : "";
    if (a.kind === "comment") out.push(`${n} Comment on ${a.url}${note}`, ...liveElement(a.element, "   "));
    else if (a.kind === "pick") out.push(`${n} Picked on ${a.url}${note}`, ...liveElement(a.element, "   "));
    else {
      const img = imageOf[i];
      const shape = a.drawing.kind === "mark" ? "Marked (pen or arrows)" : "Boxed";
      out.push(`${n} ${shape} an area on ${a.url}${note}`, `   - area: ${liveArea(a.drawing)}${img ? `; image ${img} below` : ""}`);
      out.push(...arrowLines(a.drawing.arrows, "   "));
      if (a.elements.length) {
        out.push("   - elements in it:");
        for (const e of a.elements) out.push(...liveElement(e, "     "));
      } else out.push("");
    }
  });
  if (cropError) out.push(`(The drawn areas could not be cropped: ${cropError}.)`, "");
  out.push(
    "Find each element's code from its source hint, or by searching for its text and selector; say which file you will change before you edit it. The images are crops of a fresh load of the page, so they may not show state the user had changed.",
  );
  return out.join("\n");
}
