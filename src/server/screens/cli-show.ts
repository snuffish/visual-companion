import { rmSync } from "node:fs";
import { CAPS, type ImageInput } from "../../shared/protocol.js";
import { GENERATED_SCREEN } from "../decisions/contract.js";
import type { SessionFiles } from "../session/session-files.js";
import type { DrawingShape } from "./drawings.js";
import type { ScreenBroker, ToolDeps } from "./show-screen.js";

/** What `vc show` posts to `POST /api/show`. Images are in the order the HTML names them. */
export type CliShowBody = { file: string; html: string; replaces?: string; images?: { ext: string; data: string }[] };

/** An answer `POST /api/show` gives with a status code other than 200. */
export class CliShowError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The image types a `vc show` screen may link to, with the bytes each file starts with. No SVG: it can carry script. */
const IMAGE_TYPES: Record<string, (b: Buffer) => boolean> = {
  png: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => b.subarray(0, 4).toString("latin1") === "GIF8",
  webp: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
};
export const SHOW_IMAGE_EXTS = Object.keys(IMAGE_TYPES);

/** `files/<name>` of the n-th (from 1) image a screen links to; `vc show` rewrites the HTML to these. */
export const showImageName = (file: string, n: number, ext: string) => `${file.replace(/\.html$/, "")}-img${n}.${ext}`;

const PASTED_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

/**
 * `vc show` calls waiting per broker. Each request brings its own deps, so the count lives here: a call
 * superseded by the next one must not clear `setWaiting` while the newer one still waits.
 */
const WAITING = new WeakMap<ScreenBroker, number>();

export type CliShowDeps = {
  broker: ScreenBroker;
  files: SessionFiles;
  /** A line in the vc chat, for the user only. */
  notice: (text: string) => void;
  /** The app is stopping or Claude Code stopped: no screen can be answered. */
  stopped: () => boolean;
  /** Crops drawn boxes out of a screenshot, as for show_screen. */
  drawings?: ToolDeps["drawings"];
  /** Keeps vc from stopping as idle while the screen waits. */
  setWaiting?: (waiting: boolean) => void;
};

/** Checks the body's shape and caps; returns the images decoded. Writes nothing. */
function check(body: unknown): { file: string; html: string; replaces?: string; images: { ext: string; bytes: Buffer }[] } {
  const b = body as Partial<CliShowBody> | null;
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new CliShowError(400, "the body must be a JSON object");
  if (typeof b.file !== "string" || typeof b.html !== "string") throw new CliShowError(400, "file and html must be strings");
  if (b.replaces !== undefined && (typeof b.replaces !== "string" || b.replaces.length > 200)) throw new CliShowError(400, "replaces must be a file name");
  if (GENERATED_SCREEN.test(b.file)) throw new CliShowError(400, `file names starting with contract- or compare- are vc's own; use another name than "${b.file}"`);
  const raw = b.images ?? [];
  if (!Array.isArray(raw) || raw.length > CAPS.showImages) throw new CliShowError(400, `at most ${CAPS.showImages} images`);
  let total = 0;
  const images = raw.map((img, i) => {
    const ext = (img as { ext?: unknown })?.ext;
    const data = (img as { data?: unknown })?.data;
    if (typeof ext !== "string" || !(ext in IMAGE_TYPES) || typeof data !== "string") throw new CliShowError(400, `image ${i + 1}: needs ext (${SHOW_IMAGE_EXTS.join(", ")}) and base64 data`);
    if (data.length > CAPS.imageChars) throw new CliShowError(400, `image ${i + 1} is over ${CAPS.imageChars} base64 characters`);
    total += data.length;
    const bytes = Buffer.from(data, "base64");
    if (!IMAGE_TYPES[ext]!(bytes)) throw new CliShowError(400, `image ${i + 1} is not a ${ext} file`);
    return { ext, bytes };
  });
  if (total > CAPS.imagesTotalChars) throw new CliShowError(400, `the images are over ${CAPS.imagesTotalChars} base64 characters together`);
  return { file: b.file, html: b.html, ...(b.replaces ? { replaces: b.replaces } : {}), images };
}

/**
 * Shows a screen a terminal session sent with `vc show`, in the session vc is running, and waits for
 * Send. The JSON it resolves to is show_screen's, with file paths where show_screen gives images:
 * each drawing's `image`, and `pastedImages`. `signal` aborts when the caller goes away.
 */
export async function cliShow(deps: CliShowDeps, body: unknown, signal: AbortSignal): Promise<unknown> {
  const { broker, files } = deps;
  const req = check(body);
  if (deps.stopped()) throw new CliShowError(409, "vc's session has stopped; resume it in vc, or start vc again");
  // vc show is one asker: its new screen replaces its own open one, so only the others count.
  if (broker.openScreens().filter((c) => c.asker?.kind !== "cli").length >= CAPS.openScreens) {
    throw new CliShowError(409, `${CAPS.openScreens} screens wait for the user in vc; send one of them first`);
  }
  try {
    files.newScreenPath(req.file);
  } catch (e) {
    throw new CliShowError(400, (e as Error).message);
  }
  if (signal.aborted) throw new CliShowError(499, "the caller went away");

  let id = "";
  const written: string[] = [];
  const outcome = (() => {
    try {
      req.images.forEach((img, i) => written.push(files.writeFile(showImageName(req.file, i + 1, img.ext), img.bytes)));
      return broker.show(req.file, req.html, req.replaces, { via: "cli", onOpen: (card) => (id = card.id) });
    } catch (e) {
      // Written with wx: left behind, they would block the same names on the next try.
      for (const path of written) rmSync(path, { force: true });
      throw e;
    }
  })();
  deps.notice(`A terminal session sent ${req.file} with vc show. Send answers it there; Claude here does not see it.`);
  const waiting = (WAITING.get(broker) ?? 0) + 1;
  WAITING.set(broker, waiting);
  if (waiting === 1) deps.setWaiting?.(true);
  const onAbort = () => broker.cancelIf(id, "caller-gone");
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    const o = await outcome;
    if (o.status !== "sent") return { status: o.status, file: o.file };
    const { images: pasted = [], ...sent } = o;
    let result = sent.result;
    let drawingImages: string | undefined;
    const shapes = result.drawings;
    if (shapes?.length) {
      const c = deps.drawings ? await deps.drawings(sent.file, shapes).catch((e: Error) => ({ drawings: shapes, images: [], error: e.message })) : { drawings: shapes, images: [] };
      if ("error" in c && c.error) drawingImages = `not made: ${c.error}`;
      // Pen strokes are in the crop; their point lists would only be noise.
      result = { ...result, drawings: c.drawings.map(({ strokes: _strokes, ...d }: DrawingShape) => d) };
    }
    const stem = sent.file.replace(/\.html$/, "");
    const pastedImages = pasted.map((p: ImageInput, i) => files.writeFile(`${stem}-pasted-${i + 1}.${PASTED_EXT[p.mimeType] ?? "png"}`, Buffer.from(p.data, "base64")));
    return { ...sent, result, ...(drawingImages ? { drawingImages } : {}), ...(pastedImages.length ? { pastedImages } : {}) };
  } finally {
    signal.removeEventListener("abort", onAbort);
    const left = (WAITING.get(broker) ?? 1) - 1;
    WAITING.set(broker, left);
    if (left === 0) deps.setWaiting?.(false);
  }
}
