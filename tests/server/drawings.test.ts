import { existsSync, readFileSync, statSync } from "node:fs";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import type { ShotOptions } from "../../server/browser.js";
import { checkScreenResult } from "../../server/caps.js";
import { cropDrawings, type DrawingShape } from "../../server/drawings.js";
import { screenToolContent } from "../../server/show-screen.js";
import { tempDir } from "./helpers.js";

/** A white page `w`×`h` with a black square at 100,100–150,150. */
function page(w: number, h: number): Buffer {
  const png = new PNG({ width: w, height: h });
  png.data.fill(0xff);
  for (let y = 100; y < 150; y++) for (let x = 100; x < 150; x++) png.data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
  return PNG.sync.write(png);
}

const shape = (over: Partial<DrawingShape> = {}): DrawingShape => ({ x: 90, y: 90, w: 70, h: 70, width: 800, note: "this", elements: ["#sq"], ...over });

describe("server/drawings.ts", () => {
  it("shoots the whole screen at the drawn width once and crops each box with a margin and an outline", async () => {
    const calls: ShotOptions[] = [];
    const dir = tempDir();
    const c = await cropDrawings(
      { shoot: async (_url, o) => (calls.push(o), { png: page(800, 1200), finalUrl: "", probes: {} }), screenUrl: () => "http://127.0.0.1/cap/s", dir },
      "layout.html",
      [shape(), shape({ x: 780, y: 1180, w: 50, h: 50 })],
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ width: 800, fullPage: true, kind: "mockup" });
    expect(c.images).toHaveLength(2);
    expect(c.drawings.map((d) => d.image)).toEqual([`${dir}/drawings/layout-1.png`, `${dir}/drawings/layout-2.png`]);
    const first = PNG.sync.read(readFileSync(c.drawings[0]!.image!));
    expect([first.width, first.height]).toEqual([102, 102]);
    expect(statSync(c.drawings[0]!.image!).mode & 0o777).toBe(0o600);
    // Inside the square stays black; the box edge is drawn in purple.
    const px = (x: number, y: number) => Array.from(first.data.subarray((y * first.width + x) * 4, (y * first.width + x) * 4 + 3));
    expect(px(40, 40)).toEqual([0, 0, 0]);
    expect(px(16, 40)).toEqual([0xbf, 0x5a, 0xf2]);
    // A box past the page's edge is clipped to it.
    const edge = PNG.sync.read(readFileSync(c.drawings[1]!.image!));
    expect([edge.width, edge.height]).toEqual([36, 36]);
  });

  it("returns the shapes without images, and why, when the shot fails or the screen is gone", async () => {
    const dir = tempDir();
    const failed = await cropDrawings({ shoot: async () => Promise.reject(new Error("No Chrome\nmore")), screenUrl: () => "u", dir }, "a.html", [shape()]);
    expect(failed).toEqual({ drawings: [shape()], images: [], error: "No Chrome" });
    expect(existsSync(`${dir}/drawings`)).toBe(false);
    expect((await cropDrawings({ shoot: async () => ({ png: page(10, 10), finalUrl: "", probes: {} }), screenUrl: () => null, dir }, "a.html", [shape()])).error).toMatch(/no longer/);
  });

  it("show_screen's result: the JSON, then one image block per crop; a failure is named in the JSON", async () => {
    const outcome = { status: "sent" as const, file: "a.html", result: { choices: [], fields: {}, ranks: {}, sliders: {}, comments: [], message: "", drawings: [shape()] } };
    const ok = await screenToolContent(outcome, async (_f, s) => ({ drawings: s.map((d) => ({ ...d, image: "/x/a-1.png" })), images: ["QUJD"] }));
    expect(ok).toHaveLength(2);
    expect(JSON.parse((ok[0] as { text: string }).text).result.drawings[0].image).toBe("/x/a-1.png");
    expect(ok[1]).toEqual({ type: "image", data: "QUJD", mimeType: "image/png" });
    const bad = await screenToolContent(outcome, async () => Promise.reject(new Error("boom")));
    expect(bad).toHaveLength(1);
    expect(JSON.parse((bad[0] as { text: string }).text).drawingImages).toBe("not made: boom");
    expect(await screenToolContent({ status: "cancelled", file: "a.html" }, async () => Promise.reject(new Error("unused")))).toHaveLength(1);
  });

  it("caps: drawings are checked, rounded, and capped at ten", () => {
    const r = checkScreenResult({ drawings: [{ x: 1.4, y: 2, w: 30, h: 40, width: 1280, note: "n", elements: ["#a"] }] });
    expect(r.ok && r.value.drawings).toEqual([{ x: 1, y: 2, w: 30, h: 40, width: 1280, note: "n", elements: ["#a"] }]);
    expect(checkScreenResult({ drawings: [{ x: -1, y: 0, w: 1, h: 1, width: 800, note: "", elements: [] }] }).ok).toBe(false);
    expect(checkScreenResult({ drawings: [{ x: 0, y: 0, w: 1, h: 1, width: 800, note: 3, elements: [] }] }).ok).toBe(false);
    expect(checkScreenResult({ drawings: Array.from({ length: 11 }, () => ({ x: 0, y: 0, w: 1, h: 1, width: 800, note: "", elements: [] })) }).ok).toBe(false);
  });
});
