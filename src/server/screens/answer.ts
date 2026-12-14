import type { ImageInput } from "../../shared/protocol.js";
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
  return composeAnswer(o, await crop(o.file, shapes).catch((e: Error): CroppedDrawings => notCropped(shapes, e.message)));
}

/** The line a drawing's arrow gets in a note to Claude: which element it runs from and to. Empty for an arrow that names none. */
export function arrowLines(arrows: NonNullable<DrawingShape["arrows"]> | undefined, indent: string): string[] {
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
