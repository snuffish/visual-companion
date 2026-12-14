import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import type { ShootFn, ShotKind } from "./browser.js";
import { SHOT_HEIGHT } from "../util/png-diff.js";
import type { ScreenResult } from "../../shared/protocol.js";

export type DrawingShape = NonNullable<ScreenResult["drawings"]>[number];

export type DrawingDeps = {
  shoot: ShootFn;
  /** The cap URL of the screen shown under this file name, or null when it is gone. */
  screenUrl: (file: string) => string | null;
  /** The app-session folder; crops go to its `drawings/`. */
  dir: string;
  /** `page` for the user's live app (loopback only, through the page policy); screens are `mockup`. */
  kind?: ShotKind;
  /** The crop files' name stem, `drawings/<stem>-<n>.png`; default the screen's file name without `.html`. */
  stem?: string;
};

/** One drawn box and its crop: `png` is the base64 PNG, absent when none was made; `drawing.image` is then unset. */
export type CroppedShape = { drawing: DrawingShape; png?: string };

export type CroppedDrawings = {
  /** One entry per shape asked for, in order: each box with its own crop where one was made. */
  shapes: CroppedShape[];
  /** Why no crops were made, when none were. */
  error?: string;
};

/** The shapes of a crop, each with `image` set to its PNG's path where one was made. */
export const croppedDrawings = (c: CroppedDrawings): DrawingShape[] => c.shapes.map((s) => s.drawing);

/** The base64 PNGs of a crop, in drawing order. */
export const croppedImages = (c: CroppedDrawings): string[] => c.shapes.flatMap((s) => (s.png ? [s.png] : []));

/** A crop that made nothing: the shapes unchanged, and why. */
export const notCropped = (shapes: DrawingShape[], error: string): CroppedDrawings => ({ shapes: shapes.map((drawing) => ({ drawing })), error });

/** Area around each box kept in the crop, so Claude sees what the box sits in. */
const MARGIN = 16;

/** Length of each of the two lines of an arrowhead, in px. */
const HEAD = 10;

function crop(img: PNG, box: DrawingShape): PNG | null {
  const x = Math.max(0, Math.floor(box.x - MARGIN));
  const y = Math.max(0, Math.floor(box.y - MARGIN));
  const w = Math.min(img.width - x, Math.ceil(box.w + 2 * MARGIN));
  const h = Math.min(img.height - y, Math.ceil(box.h + 2 * MARGIN));
  if (w <= 0 || h <= 0) return null;
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(img, out, x, y, w, h, 0, 0);
  const paint = (px: number, py: number) => {
    if (px < 0 || py < 0 || px >= w || py >= h) return;
    const i = (py * w + px) * 4;
    out.data[i] = 0xbf;
    out.data[i + 1] = 0x5a;
    out.data[i + 2] = 0xf2;
    out.data[i + 3] = 0xff;
  };
  if (box.kind === "mark") {
    // Pen strokes and arrows as 3 px lines: a disc stamped every half pixel along each segment.
    const disc = (cx: number, cy: number) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) paint(Math.round(cx) - x + dx, Math.round(cy) - y + dy);
    };
    const line = (a: [number, number], b: [number, number]) => {
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
      for (let s = 0; s <= steps; s++) disc(a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps);
    };
    for (const stroke of box.strokes ?? []) {
      if (stroke.length === 1) disc(stroke[0]![0], stroke[0]![1]);
      for (let i = 1; i < stroke.length; i++) line(stroke[i - 1]!, stroke[i]!);
    }
    for (const a of box.arrows ?? []) {
      line(a.from, a.to);
      const angle = Math.atan2(a.to[1] - a.from[1], a.to[0] - a.from[0]);
      for (const side of [-1, 1]) {
        const t = angle + Math.PI + (side * Math.PI) / 6;
        line(a.to, [a.to[0] + HEAD * Math.cos(t), a.to[1] + HEAD * Math.sin(t)]);
      }
    }
    return out;
  }
  // The box itself, 2 px in the drawing colour, so the crop shows what was marked.
  const bx = Math.round(box.x) - x;
  const by = Math.round(box.y) - y;
  for (let t = 0; t < 2; t++) {
    for (let px = bx; px < bx + box.w; px++) {
      paint(px, by + t);
      paint(px, by + Math.round(box.h) - 1 - t);
    }
    for (let py = by; py < by + box.h; py++) {
      paint(bx + t, py);
      paint(bx + Math.round(box.w) - 1 - t, py);
    }
  }
  return out;
}

/**
 * Screenshots the screen as Claude wrote it (the whole page, at the width the user drew at) and crops
 * each box out of it, saved as `drawings/<screen>-<n>.png`. The user's picks are not in the shot: it is
 * the screen as shown before they changed anything.
 */
export async function cropDrawings(deps: DrawingDeps, file: string, shapes: DrawingShape[]): Promise<CroppedDrawings> {
  if (!shapes.length) return { shapes: [] };
  const url = deps.screenUrl(file);
  if (!url) return notCropped(shapes, "the screen is no longer available");
  const folder = join(deps.dir, "drawings");
  const stem = deps.stem ?? file.replace(/\.html$/, "");
  const shots = new Map<number, PNG>();
  const made: CroppedShape[] = [];
  try {
    for (const s of shapes) {
      const width = Math.min(2560, Math.max(320, s.width));
      let img = shots.get(width);
      if (!img) {
        const shot = await deps.shoot(url, { width, height: SHOT_HEIGHT, theme: "light", kind: deps.kind ?? "mockup", selectors: [], fullPage: true });
        img = PNG.sync.read(shot.png);
        shots.set(width, img);
      }
      const part = crop(img, s);
      if (!part) {
        made.push({ drawing: s });
        continue;
      }
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      let n = 1;
      while (existsSync(join(folder, `${stem}-${n}.png`))) n++;
      const path = join(folder, `${stem}-${n}.png`);
      const png = PNG.sync.write(part);
      writeFileSync(path, png, { mode: 0o600 });
      made.push({ drawing: { ...s, image: path }, png: png.toString("base64") });
    }
  } catch (e) {
    return notCropped(shapes, (e as Error).message.split("\n")[0]!);
  }
  return { shapes: made };
}
