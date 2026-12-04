import { CAPS, IMAGE_TYPES, type ImageInput } from "../../shared/protocol";

/** A pasted image waiting in the composer. */
export type Attachment = ImageInput & { id: string };

/** Claude's recommended longest side; larger images are scaled down before sending. */
const MAX_SIDE = 1568;
/** Bytes that fit CAPS.imageChars once base64-encoded. */
const MAX_BYTES = Math.floor((CAPS.imageChars * 3) / 4);

const allowed = (type: string) => (IMAGE_TYPES as readonly string[]).includes(type);

/** Image files from a paste or drop. */
export function imageFiles(data: DataTransfer | null): File[] {
  return Array.from(data?.files ?? []).filter((f) => f.type.startsWith("image/"));
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((r) => canvas.toBlob(r, type, quality));
}

/** Scales an image down when it is too large or of a type Claude does not take; null if the browser cannot. */
async function reencode(file: File): Promise<Blob | null> {
  if (typeof createImageBitmap !== "function") return null;
  const bmp = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= MAX_BYTES && allowed(file.type)) return null;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const png = await toBlob(canvas, "image/png");
    if (png && png.size <= MAX_BYTES) return png;
    return toBlob(canvas, "image/jpeg", 0.85);
  } finally {
    bmp.close();
  }
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error ?? new Error("could not read the image"));
    r.readAsDataURL(blob);
  });
}

/** Reads a pasted file into an attachment, scaled to Claude's limits. Throws a message fit for the user. */
export async function readImage(file: File): Promise<Attachment> {
  const blob = (await reencode(file).catch(() => null)) ?? file;
  if (!allowed(blob.type)) throw new Error("Only PNG, JPEG, GIF and WebP images can be sent.");
  if (blob.size > MAX_BYTES) throw new Error("That image is too large to send.");
  return { id: crypto.randomUUID(), mimeType: blob.type, data: await base64(blob) };
}

/** Why these attachments cannot all go in one message, or null when they can. */
export function attachmentProblem(list: ImageInput[]): string | null {
  if (list.length > CAPS.images) return `At most ${CAPS.images} images per message.`;
  if (list.reduce((n, i) => n + i.data.length, 0) > CAPS.imagesTotalChars) return "These images are too large together. Remove one.";
  return null;
}

export const dataUrl = (i: ImageInput) => `data:${i.mimeType};base64,${i.data}`;
