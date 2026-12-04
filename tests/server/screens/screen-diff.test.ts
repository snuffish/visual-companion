import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import type { ShootFn } from "../../../src/server/screens/browser.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { diffScreens } from "../../../src/server/screens/screen-diff.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { FakeClock, tempDir } from "../helpers.js";

/** A solid PNG; `stripe` paints the left half another colour. */
function png(w: number, h: number, stripe = false): Buffer {
  const img = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dark = stripe && x < w / 2;
      img.data[i] = dark ? 0 : 255;
      img.data[i + 1] = dark ? 0 : 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = 255;
    }
  return PNG.sync.write(img);
}

describe("server/screen-diff.ts", () => {
  it("shoots both screens as mockups at the clamped width and diffs them", async () => {
    const calls: { url: string; width: number; kind: string }[] = [];
    const shoot: ShootFn = async (url, o) => {
      calls.push({ url, width: o.width, kind: o.kind });
      return { png: png(60, 30, url.endsWith("b")), finalUrl: url, probes: {} };
    };
    const d = await diffScreens({ shoot, mockupUrl: (id) => `http://127.0.0.1:1/cap/x/c/${id}` }, "a", "b", 99999);
    expect(calls).toEqual([
      { url: "http://127.0.0.1:1/cap/x/c/a", width: 2560, kind: "mockup" },
      { url: "http://127.0.0.1:1/cap/x/c/b", width: 2560, kind: "mockup" },
    ]);
    expect(d.percent).toBe(50);
    expect(d.grid[0]![0]).toBe(0);
    expect(d.grid[0]![2]).toBe(100);
    expect(d.image.startsWith("data:image/png;base64,")).toBe(true);
    await expect(diffScreens({ shoot, mockupUrl: () => null }, "a", "b")).rejects.toThrow(/shown in this session/);
  });
});

describe("hub diff-screens", () => {
  function setup(diff?: (a: string, b: string, w?: number) => Promise<never> | Promise<any>) {
    const hub = new Hub({ files: new SessionFiles(tempDir(), "s1"), context: { cwd: "/w", forkOf: null, sessionId: null }, screenUrl: (id) => id, clock: new FakeClock(), diffScreens: diff });
    const got: ServerMsg[] = [];
    const tab: Client = { send: (m) => got.push(m) };
    hub.connect(tab);
    void hub.screens.show("a.html", "<p>a</p>");
    const a = hub.screens.current()!.id;
    void hub.screens.show("a-v2.html", "<p>b</p>");
    const b = hub.screens.current()!.id;
    return { hub, tab, got, a, b, last: () => got[got.length - 1] };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("answers the asking tab with the diff, or the reason it could not", async () => {
    const result = { percent: 80, grid: [[100]], sizeMismatch: false, width: 800, height: 900, image: "data:" };
    const seen: unknown[] = [];
    const ok = setup(async (x, y, w) => (seen.push([x, y, w]), result));
    ok.hub.handle(ok.tab, { type: "diff-screens", before: ok.a, after: ok.b, width: 800 });
    await flush();
    expect(seen).toEqual([[ok.a, ok.b, 800]]);
    expect(ok.last()).toEqual({ type: "screen-diff", before: ok.a, after: ok.b, diff: result });

    ok.hub.handle(ok.tab, { type: "diff-screens", before: ok.a, after: "nope" });
    await flush();
    expect(ok.last()).toMatchObject({ type: "screen-diff", error: expect.stringMatching(/shown in this session/) });

    const none = setup();
    none.hub.handle(none.tab, { type: "diff-screens", before: none.a, after: none.b });
    await flush();
    expect(none.last()).toMatchObject({ error: "Pixel diff is not available here." });

    const broken = setup(async () => {
      throw new Error("No Chrome found");
    });
    broken.hub.handle(broken.tab, { type: "diff-screens", before: broken.a, after: broken.b });
    await flush();
    expect(broken.last()).toMatchObject({ error: "No Chrome found" });
  });

  it("runs one diff at a time", async () => {
    let release: () => void = () => {};
    const s = setup(() => new Promise((r) => (release = () => r({ percent: 1, grid: [], sizeMismatch: false, width: 1, height: 1, image: "" }))));
    s.hub.handle(s.tab, { type: "diff-screens", before: s.a, after: s.b });
    s.hub.handle(s.tab, { type: "diff-screens", before: s.a, after: s.b });
    await flush();
    expect(s.last()).toMatchObject({ error: expect.stringMatching(/already running/) });
    release();
    await flush();
    expect(s.last()).toMatchObject({ diff: { percent: 1 } });
  });
});
