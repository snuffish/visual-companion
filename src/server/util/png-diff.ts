import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

/** Every shot is this tall; widths come from the call. */
export const SHOT_HEIGHT = 900;

export type Diff = { width: number; height: number; percent: number; grid: number[][]; diff: Buffer; sizeMismatch: boolean };

function crop(img: PNG, width: number, height: number): PNG {
  if (img.width === width && img.height === height) return img;
  const out = new PNG({ width, height });
  PNG.bitblt(img, out, 0, 0, width, height, 0, 0);
  return out;
}

/**
 * Pixel diff of two PNGs, cut to the size they share first (pixelmatch needs equal sizes).
 * `percent` is how much matches overall; `grid` the same per third of the width and height.
 */
export function diffPngs(a: Buffer, b: Buffer): Diff {
  const ia = PNG.sync.read(a);
  const ib = PNG.sync.read(b);
  const width = Math.min(ia.width, ib.width);
  const height = Math.min(ia.height, ib.height);
  const ca = crop(ia, width, height);
  const cb = crop(ib, width, height);
  const out = new PNG({ width, height });
  const bad = pixelmatch(ca.data, cb.data, out.data, width, height, { threshold: 0.1 });
  const cells = [0, 1, 2].map(() => [0, 0, 0]);
  const sizes = [0, 1, 2].map(() => [0, 0, 0]);
  for (let y = 0; y < height; y++) {
    const gy = Math.min(2, Math.floor((y * 3) / height));
    for (let x = 0; x < width; x++) {
      const gx = Math.min(2, Math.floor((x * 3) / width));
      sizes[gy]![gx]! += 1;
      const i = (y * width + x) * 4;
      if (out.data[i] === 255 && out.data[i + 1] === 0 && out.data[i + 2] === 0) cells[gy]![gx]! += 1;
    }
  }
  const pct = (bad: number, all: number) => (all ? Math.round((1 - bad / all) * 1000) / 10 : 100);
  return {
    width,
    height,
    percent: pct(bad, width * height),
    grid: cells.map((row, gy) => row.map((n, gx) => pct(n, sizes[gy]![gx]!))),
    diff: PNG.sync.write(out),
    sizeMismatch: ia.width !== ib.width || ia.height !== ib.height,
  };
}
