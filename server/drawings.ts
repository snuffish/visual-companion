import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import type { ShootFn } from "./browser.js";
import { SHOT_HEIGHT } from "./compare.js";
import type { ScreenResult } from "./protocol.js";

export type DrawingShape = NonNullable<ScreenResult["drawings"]>[number];

export type DrawingDeps = {
  shoot: ShootFn;
  /** The cap URL of the screen shown under this file name, or null when it is gone. */
  screenUrl: (file: string) => string | null;
  /** The app-session folder; crops go to its `drawings/`. */
  dir: string;
};

export type CroppedDrawings = {
  /** The shapes, each with `image` set to its PNG's path where one was made. */
  drawings: DrawingShape[];
  /** Base64 PNGs, one per shape that got an image, in the same order. */
  images: string[];
  /** Why no images were made, when none were. */
  error?: string;
};

/** Area around each box kept in the crop, so Claude sees what the box sits in. */
const MARGIN = 16;

function crop(img: PNG, box: { x: number; y: number; w: number; h: number }): PNG | null {
  const x = Math.max(0, Math.floor(box.x - MARGIN));
  const y = Math.max(0, Math.floor(box.y - MARGIN));
  const w = Math.min(img.width - x, Math.ceil(box.w + 2 * MARGIN));
  const h = Math.min(img.height - y, Math.ceil(box.h + 2 * MARGIN));
  if (w <= 0 || h <= 0) return null;
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(img, out, x, y, w, h, 0, 0);
  // The box itself, 2 px in the drawing colour, so the crop shows what was marked.
  const bx = Math.round(box.x) - x;
  const by = Math.round(box.y) - y;
  const paint = (px: number, py: number) => {
    if (px < 0 || py < 0 || px >= w || py >= h) return;
    const i = (py * w + px) * 4;
    out.data[i] = 0xbf;
    out.data[i + 1] = 0x5a;
    out.data[i + 2] = 0xf2;
    out.data[i + 3] = 0xff;
  };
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
  if (!shapes.length) return { drawings: [], images: [] };
  const url = deps.screenUrl(file);
  if (!url) return { drawings: shapes, images: [], error: "the screen is no longer available" };
  const folder = join(deps.dir, "drawings");
  const stem = file.replace(/\.html$/, "");
  const shots = new Map<number, PNG>();
  const drawings: DrawingShape[] = [];
  const images: string[] = [];
  try {
    for (const s of shapes) {
      const width = Math.min(2560, Math.max(320, s.width));
      let img = shots.get(width);
      if (!img) {
        const shot = await deps.shoot(url, { width, height: SHOT_HEIGHT, theme: "light", kind: "mockup", selectors: [], fullPage: true });
        img = PNG.sync.read(shot.png);
        shots.set(width, img);
      }
      const part = crop(img, s);
      if (!part) {
        drawings.push(s);
        continue;
      }
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      let n = 1;
      while (existsSync(join(folder, `${stem}-${n}.png`))) n++;
      const path = join(folder, `${stem}-${n}.png`);
      const png = PNG.sync.write(part);
      writeFileSync(path, png, { mode: 0o600 });
      drawings.push({ ...s, image: path });
      images.push(png.toString("base64"));
    }
  } catch (e) {
    return { drawings: shapes, images: [], error: (e as Error).message.split("\n")[0] };
  }
  return { drawings, images };
}
