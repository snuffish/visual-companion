import type { ShootFn } from "./browser.js";
import { diffPngs, SHOT_HEIGHT } from "../util/png-diff.js";

export type ScreenDiff = {
  /** How much of the two screens matches, in percent. */
  percent: number;
  /** The same per third of the width and height, top row first. */
  grid: number[][];
  /** The screens rendered at different sizes; the diff covers the part they share. */
  sizeMismatch: boolean;
  width: number;
  height: number;
  /** The diff image: differences in red over a faded copy, as a data: URL the app page may show. */
  image: string;
};

export type ScreenDiffDeps = {
  shoot: ShootFn;
  /** Absolute cap URL of a shown screen, from its id; null for an id this session never showed. */
  mockupUrl: (screenId: string) => string | null;
};

const clampWidth = (w: unknown) => (typeof w === "number" && Number.isFinite(w) ? Math.min(2560, Math.max(320, Math.round(w))) : 1280);

/** Screenshots two of this session's screens at one width and diffs them. Nothing is written to disk. */
export async function diffScreens(deps: ScreenDiffDeps, beforeId: string, afterId: string, width?: unknown): Promise<ScreenDiff> {
  const before = deps.mockupUrl(beforeId);
  const after = deps.mockupUrl(afterId);
  if (!before || !after) throw new Error("Both screens must be ones shown in this session.");
  const opts = { width: clampWidth(width), height: SHOT_HEIGHT, theme: "light" as const, kind: "mockup" as const, selectors: [] };
  const a = await deps.shoot(before, opts);
  const b = await deps.shoot(after, opts);
  const d = diffPngs(a.png, b.png);
  return { percent: d.percent, grid: d.grid, sizeMismatch: d.sizeMismatch, width: d.width, height: d.height, image: `data:image/png;base64,${d.diff.toString("base64")}` };
}
