// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FrameMsg } from "../../web/src/frame-protocol";
import { elementsIn, install, MAX_DRAWINGS } from "../../web/src/screen-runtime/runtime";

const SCREEN = `
<main id="vc-screen">
  <div class="options"><div class="option" data-choice="a" id="oa"><h3>A</h3></div><div class="option" data-choice="b" id="ob"><h3>B</h3></div></div>
  <section id="grid"><p id="p1">one</p><p id="p2">two</p><p id="p3">three</p></section>
</main>`;

/** jsdom has no layout: give elements boxes by id. */
const boxes: Record<string, [number, number, number, number]> = {
  "vc-screen": [0, 0, 1000, 800],
  oa: [0, 0, 500, 100],
  ob: [500, 0, 500, 100],
  grid: [0, 200, 1000, 300],
  p1: [10, 210, 100, 20],
  p2: [10, 240, 100, 20],
  p3: [10, 400, 100, 20],
};
const layout = () => {
  for (const el of Array.from(document.querySelectorAll("*"))) {
    const b = boxes[el.id];
    el.getBoundingClientRect = () => {
      const [x, y, w, h] = b ?? [0, 0, 0, 0];
      return { left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, x, y, toJSON: () => ({}) } as DOMRect;
    };
  }
};

let posted: FrameMsg[];
const drag = (x1: number, y1: number, x2: number, y2: number, target: Element = document.body) => {
  target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: x1, clientY: y1 }));
  document.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: x2, clientY: y2 }));
  document.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: x2, clientY: y2 }));
};

// Runtimes stay attached to the shared document: leave draw mode so an earlier test's runtime draws nothing.
afterEach(() => {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
});

beforeEach(() => {
  document.body.className = "";
  document.body.innerHTML = SCREEN;
  layout();
  posted = [];
});

describe("web/src/screen-runtime/runtime.ts drawings", () => {
  it("elementsIn: the outermost elements wholly inside, else the smallest holder", () => {
    const root = document.getElementById("vc-screen")!;
    expect(elementsIn(root, { x: 0, y: 200, w: 200, h: 70 }, { x: 0, y: 0 }).map((e) => e.id)).toEqual(["p1", "p2"]);
    expect(elementsIn(root, { x: 0, y: 190, w: 1000, h: 320 }, { x: 0, y: 0 }).map((e) => e.id)).toEqual(["grid"]);
    expect(elementsIn(root, { x: 300, y: 300, w: 20, h: 20 }, { x: 0, y: 0 }).map((e) => e.id)).toEqual(["grid"]);
  });

  it("D toggles draw mode; a drag makes a box with a note and the elements it covers", () => {
    const rt = install(document, (m) => posted.push(m));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true }));
    expect(rt.drawMode()).toBe(true);
    expect(posted).toContainEqual({ vc: "screen", type: "draw-mode", on: true });
    drag(0, 200, 200, 270, document.getElementById("p1")!);
    const note = document.querySelector<HTMLTextAreaElement>(".vc-box-note textarea")!;
    note.value = "too cramped";
    note.dispatchEvent(new Event("input", { bubbles: true }));
    const s = rt.state();
    expect(s.drawings).toEqual([{ x: 0, y: 200, w: 200, h: 70, width: expect.any(Number), note: "too cramped", elements: ["#p1", "#p2"] }]);
    const last = posted.filter((m) => m.type === "state").at(-1) as Extract<FrameMsg, { type: "state" }>;
    expect(last.summary).toBe("1 drawing");
  });

  it("a click in draw mode picks nothing, a tiny drag makes no box, and Escape leaves the mode", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.setDrawMode(true);
    document.getElementById("oa")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    drag(10, 10, 14, 14);
    expect(rt.state().choices).toEqual([]);
    expect(rt.state().drawings).toBeUndefined();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(rt.drawMode()).toBe(false);
  });

  it("comment mode and draw mode exclude each other", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.setDrawMode(true);
    rt.setCommentMode(true);
    expect(rt.drawMode()).toBe(false);
    rt.setDrawMode(true);
    expect(rt.commentMode()).toBe(false);
  });

  it("× removes a box; apply restores boxes up to the cap and skips junk", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.setDrawMode(true);
    drag(0, 0, 100, 100);
    document.querySelector<HTMLButtonElement>(".vc-box-note button")!.click();
    expect(rt.state().drawings).toBeUndefined();
    const many = Array.from({ length: MAX_DRAWINGS + 3 }, (_, i) => ({ x: i, y: 0, w: 20, h: 20, width: 800, note: `n${i}` }));
    rt.apply({ drawings: [{ x: -1, y: 0, w: 20, h: 20 }, { x: 0, y: 0, w: 2, h: 2 }, "junk", ...many] });
    expect(rt.state().drawings).toHaveLength(MAX_DRAWINGS);
    expect(rt.state().drawings![0]).toMatchObject({ x: 0, width: 800, note: "n0" });
    expect(document.querySelectorAll(".vc-box")).toHaveLength(MAX_DRAWINGS);
  });
});
