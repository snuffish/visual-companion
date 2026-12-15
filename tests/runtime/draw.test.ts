// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FrameMsg } from "../../src/shared/frame-protocol";
import { elementsIn, install, MAX_DRAWINGS, simplify } from "../../src/runtime/index";
import { MAX_DRAW_SIZE } from "../../src/shared/limits";
import { CAPS } from "../../src/shared/protocol";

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

describe("src/runtime: drawings", () => {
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
    expect(posted).toContainEqual({ vc: "screen", type: "draw-mode", on: true, tool: "box" });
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

  it("a cancelled pointer drops the drag: no box, no ghost, and the next drag starts clean", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.setDrawMode(true);
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 0, clientY: 0 }));
    document.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 100, clientY: 100 }));
    document.dispatchEvent(new MouseEvent("pointercancel", { bubbles: true }));
    expect(document.querySelector(".vc-box-ghost")).toBeNull();
    document.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 100, clientY: 100 }));
    expect(rt.state().drawings).toBeUndefined();
    drag(0, 200, 200, 270);
    expect(rt.state().drawings).toHaveLength(1);
  });

  it("a note takes at most CAPS.value characters, and a box is at most MAX_DRAW_SIZE across", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.apply({ drawings: [{ x: 0, y: 0, w: MAX_DRAW_SIZE + 500, h: 20, width: 800, note: "x".repeat(CAPS.value + 5) }] });
    expect(document.querySelector<HTMLTextAreaElement>(".vc-box-note textarea")!.maxLength).toBe(CAPS.value);
    expect(rt.state().drawings![0]).toMatchObject({ w: MAX_DRAW_SIZE, note: "x".repeat(CAPS.value) });
  });
});

type Rect = [number, number, number, number];
const byId = (rects: Record<string, Rect>) => Object.fromEntries(Object.entries(rects).map(([id, r]) => [`#${id}`, r]));

/**
 * A runtime in a document of its own, so keys and pointer events reach no earlier test's runtime.
 * `rects` gives boxes by selector; every other element has none.
 */
function fresh(html = SCREEN, rects: Record<string, Rect> = byId(boxes)) {
  const iframe = document.createElement("iframe");
  document.body.appendChild(iframe);
  const win = iframe.contentWindow! as Window & typeof globalThis;
  const doc = iframe.contentDocument!;
  doc.body.innerHTML = html;
  const rectOf = new Map<Element, Rect>();
  for (const [sel, r] of Object.entries(rects)) for (const el of Array.from(doc.querySelectorAll(sel))) rectOf.set(el, r);
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    const b = rectOf.get(el);
    el.getBoundingClientRect = () => {
      const [x, y, w, h] = b ?? [0, 0, 0, 0];
      return { left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, x, y, toJSON: () => ({}) } as DOMRect;
    };
  }
  const sent: FrameMsg[] = [];
  const rt = install(doc, (m) => sent.push(m));
  const key = (k: string) => doc.dispatchEvent(new win.KeyboardEvent("keydown", { key: k, bubbles: true }));
  const pointer = (type: string, [x, y]: [number, number], target: EventTarget = doc) =>
    target.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
  /** A drag through the points with the current tool. */
  const stroke = (...pts: [number, number][]) => {
    pointer("pointerdown", pts[0]!, doc.body);
    for (const p of pts.slice(1)) pointer("pointermove", p);
    pointer("pointerup", pts.at(-1)!);
  };
  const note = (i: number, text: string) => {
    const t = doc.querySelectorAll<HTMLTextAreaElement>(".vc-box-note textarea")[i]!;
    t.value = text;
    t.dispatchEvent(new win.Event("input", { bubbles: true }));
  };
  return { rt, doc, sent, key, stroke, note };
}

describe("src/runtime: pen and arrow", () => {
  it("B, W and A switch the tool in draw mode; D keeps the last tool; outside draw mode B is forwarded", () => {
    const { rt, doc, sent, key } = fresh();
    key("b");
    expect(sent).toContainEqual({ vc: "screen", type: "key", key: "b", code: "", shift: false, alt: false });
    key("d");
    key("w");
    expect(sent.at(-1)).toEqual({ vc: "screen", type: "draw-mode", on: true, tool: "pen" });
    expect(doc.body.classList.contains("vc-tool-pen")).toBe(true);
    key("a");
    expect(sent.at(-1)).toEqual({ vc: "screen", type: "draw-mode", on: true, tool: "arrow" });
    key("d");
    expect(rt.drawMode()).toBe(false);
    expect(doc.body.classList.contains("vc-tool-arrow")).toBe(false);
    key("d");
    expect(sent.at(-1)).toEqual({ vc: "screen", type: "draw-mode", on: true, tool: "arrow" });
    rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "pen" });
    expect(doc.body.classList.contains("vc-tool-pen")).toBe(true);
    rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "spray" as never });
    expect(doc.body.classList.contains("vc-tool-pen")).toBe(true);
  });

  it("strokes join the open mark until its note gets text; the next stroke starts a new mark", () => {
    const { rt, stroke, note, doc } = fresh();
    rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "pen" });
    stroke([20, 215], [60, 216], [100, 215]);
    stroke([20, 245], [60, 246], [100, 245]);
    let s = rt.state().drawings!;
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ kind: "mark", note: "", elements: ["#p1", "#p2"] });
    expect(s[0]!.strokes).toHaveLength(2);
    // The outline box holds both strokes plus 4 px; the 1 px wobbles were simplified away.
    expect(s[0]!.strokes).toEqual([[[20, 215], [100, 215]], [[20, 245], [100, 245]]]);
    expect(s[0]).toMatchObject({ x: 16, y: 211, w: 88, h: 38 });
    note(0, "tighten");
    stroke([20, 405], [100, 405]);
    s = rt.state().drawings!;
    expect(s).toHaveLength(2);
    expect(s[0]!.strokes).toHaveLength(2);
    expect(s[1]!.strokes).toEqual([[[20, 405], [100, 405]]]);
    expect(Array.from(doc.querySelectorAll(".vc-box-note b")).map((b) => b.textContent)).toEqual(["〰1", "〰2"]);
  });

  it("Enter and switching to Box close the open mark; a click makes no stroke", () => {
    const { rt, stroke, key } = fresh();
    rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "pen" });
    stroke([20, 215], [21, 216]);
    expect(rt.state().drawings).toBeUndefined();
    stroke([20, 215], [100, 215]);
    key("Enter");
    stroke([20, 245], [100, 245]);
    key("b");
    key("w");
    stroke([20, 405], [100, 405]);
    expect(rt.state().drawings).toHaveLength(3);
  });

  it("Z takes back the last stroke or arrow, and an emptied mark goes", () => {
    const { rt, stroke, key, doc } = fresh();
    rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "pen" });
    stroke([20, 215], [100, 215]);
    key("a");
    stroke([20, 215], [20, 405]);
    expect(rt.state().drawings![0]).toMatchObject({ strokes: [[[20, 215], [100, 215]]], arrows: [{ from: [20, 215], to: [20, 405] }] });
    key("z");
    expect(rt.state().drawings![0]!.arrows).toEqual([]);
    key("z");
    expect(rt.state().drawings).toBeUndefined();
    expect(doc.querySelectorAll(".vc-mark, .vc-box-note")).toHaveLength(0);
    key("z");
    expect(rt.state().drawings).toBeUndefined();
  });

  it("an arrow names the elements under its tail and head; a short one is a click", () => {
    const { rt, stroke } = fresh();
    rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "arrow" });
    stroke([20, 215], [25, 220]);
    expect(rt.state().drawings).toBeUndefined();
    stroke([20, 215], [20, 300], [20, 405]);
    const [mark] = rt.state().drawings!;
    expect(mark!.arrows).toEqual([{ from: [20, 215], to: [20, 405], fromElement: "#p1", toElement: "#p3" }]);
    expect(mark!.elements).toEqual(["#p1", "#p3"]);
  });

  describe("arrow ends on a diagram (the /vc:explain markup rule)", () => {
    const LANES = `
<main id="vc-screen">
  <section id="l-x"><div id="n-a"><span>a.ts</span></div><div id="n-b"><span>b.ts</span></div></section>
  <section id="l-y"><div id="n-c"><span>c.ts</span></div></section>
</main>`;
    const laneRects: Record<string, Rect> = {
      "#vc-screen": [0, 0, 1000, 800],
      "#l-x": [0, 0, 500, 800],
      "#l-y": [500, 0, 500, 800],
      "#n-a": [20, 20, 200, 100],
      "#n-a > span": [30, 30, 80, 20],
      "#n-b": [20, 200, 200, 100],
      "#n-b > span": [30, 210, 80, 20],
      "#n-c": [520, 20, 200, 100],
      "#n-c > span": [530, 30, 80, 20],
    };
    /** Two boxes and a full-size SVG edge layer, `first` or last among the siblings. */
    const withEdges = (first: boolean) => {
      const nodes = `<div id="n-a"><span>a.ts</span></div><div id="n-b"><span>b.ts</span></div>`;
      const svg = `<svg><line x1="120" y1="120" x2="120" y2="200"></line></svg>`;
      return `<main id="vc-screen">${first ? svg + nodes : nodes + svg}</main>`;
    };
    const edgeRects: Record<string, Rect> = {
      "#vc-screen": [0, 0, 1000, 800],
      svg: [0, 0, 1000, 800],
      "#n-a": [20, 20, 200, 100],
      "#n-a > span": [30, 30, 80, 20],
      "#n-b": [20, 200, 200, 100],
      "#n-b > span": [30, 210, 80, 20],
    };
    const arrow = (html: string, rects: Record<string, Rect>, from: [number, number], to: [number, number]) => {
      const { rt, stroke } = fresh(html, rects);
      rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "arrow" });
      stroke(from, to);
      return rt.state().drawings![0]!.arrows![0];
    };

    it("an end on a box's label names the box by its id", () => {
      expect(arrow(LANES, laneRects, [40, 40], [540, 40])).toMatchObject({ fromElement: "#n-a > span", toElement: "#n-c > span" });
    });

    it("an end in a lane's gap names the lane", () => {
      expect(arrow(LANES, laneRects, [40, 40], [700, 500])).toMatchObject({ fromElement: "#n-a > span", toElement: "#l-y" });
    });

    it("an SVG edge layer after the boxes leaves both ends on the boxes", () => {
      expect(arrow(withEdges(false), edgeRects, [40, 40], [40, 220])).toMatchObject({ fromElement: "#n-a > span", toElement: "#n-b > span" });
    });

    it("an SVG edge layer before the boxes takes both ends, so no box is named", () => {
      expect(arrow(withEdges(true), edgeRects, [40, 40], [40, 220])).toMatchObject({ fromElement: "#vc-screen > svg", toElement: "#vc-screen > svg" });
    });
  });

  describe("arrow ends on a schematic map (the /vc:circuit markup)", () => {
    // A net chip strip, a lane with a part box holding pin rows, and the SVG net layer after them.
    const MAP = `
<main id="vc-screen">
  <div class="nets"><span id="net-plus-3v3">+3V3</span><span id="net-sda">SDA</span></div>
  <section id="l-mcu"><div id="n-u2"><b>U2</b><div id="n-u2--1">1 VDD</div><div id="n-u2--3">3 SDA</div></div></section>
  <svg><line x1="200" y1="190" x2="200" y2="300"></line></svg>
</main>`;
    const rects: Record<string, Rect> = {
      "#vc-screen": [0, 0, 1000, 800],
      ".nets": [0, 0, 1000, 60],
      "#net-plus-3v3": [20, 20, 60, 20],
      "#net-sda": [100, 20, 60, 20],
      "#l-mcu": [0, 100, 1000, 700],
      "#n-u2": [20, 120, 300, 200],
      "#n-u2 > b": [30, 125, 40, 20],
      "#n-u2--1": [30, 150, 280, 30],
      "#n-u2--3": [30, 190, 280, 30],
      svg: [0, 0, 1000, 800],
    };
    const arrow = (from: [number, number], to: [number, number]) => {
      const { rt, stroke } = fresh(MAP, rects);
      rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "arrow" });
      stroke(from, to);
      return rt.state().drawings![0]!.arrows![0];
    };

    it("pin row to pin row names both pins", () => {
      expect(arrow([40, 160], [40, 200])).toMatchObject({ fromElement: "#n-u2--1", toElement: "#n-u2--3" });
    });

    it("pin row to a net chip names the pin and the net", () => {
      expect(arrow([40, 200], [120, 30])).toMatchObject({ fromElement: "#n-u2--3", toElement: "#net-sda" });
    });

    it("the part's title names the box, and the lane's gap names the lane", () => {
      expect(arrow([40, 130], [700, 600])).toMatchObject({ fromElement: "#n-u2 > b", toElement: "#l-mcu" });
    });
  });

  describe("arrow ends between two block boxes (the /vc:circuit blocks screen)", () => {
    // Block boxes with a title and a line of text, and the SVG signal layer after them.
    const BLOCKS = `
<main id="vc-screen">
  <div id="b-power"><b>Power</b><p>5 V in, 3.3 V out</p></div>
  <div id="b-mcu"><b>MCU</b><p>3.3 V</p></div>
  <svg><line x1="220" y1="80" x2="400" y2="80"></line></svg>
</main>`;
    const rects: Record<string, Rect> = {
      "#vc-screen": [0, 0, 1000, 800],
      "#b-power": [20, 20, 200, 120],
      "#b-power > b": [30, 30, 80, 20],
      "#b-power > p": [30, 60, 180, 20],
      "#b-mcu": [400, 20, 200, 120],
      "#b-mcu > b": [410, 30, 80, 20],
      "#b-mcu > p": [410, 60, 180, 20],
      svg: [0, 0, 1000, 800],
    };
    const arrow = (from: [number, number], to: [number, number]) => {
      const { rt, stroke } = fresh(BLOCKS, rects);
      rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "arrow" });
      stroke(from, to);
      return rt.state().drawings![0]!.arrows![0];
    };

    it("box to box names both blocks, past the signal layer", () => {
      expect(arrow([150, 110], [550, 110])).toMatchObject({ fromElement: "#b-power", toElement: "#b-mcu" });
    });

    it("an end on a block's title or text still names that block", () => {
      expect(arrow([40, 35], [420, 65])).toMatchObject({ fromElement: "#b-power > b", toElement: "#b-mcu > p" });
    });
  });

  it("a flat line comes back after a reload, as it was sent", () => {
    const a = fresh();
    a.rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "pen" });
    a.stroke([20, 215], [60, 215], [100, 215]);
    a.note(0, "underline");
    const sent = a.rt.state();
    expect(sent.drawings![0]).toMatchObject({ h: 8, strokes: [[[20, 215], [100, 215]]] });
    const b = fresh();
    b.rt.apply(sent);
    expect(b.rt.state().drawings).toEqual(sent.drawings);
    // Restored marks are closed: a new stroke starts its own mark, even with the note emptied.
    b.rt.handle({ vc: "parent", type: "draw-mode", on: true, tool: "pen" });
    b.note(0, "");
    b.stroke([20, 245], [100, 245]);
    expect(b.rt.state().drawings).toHaveLength(2);
  });

  it("boxes and marks share the cap of ten", () => {
    const { rt, stroke, key } = fresh();
    rt.setDrawMode(true);
    for (let i = 0; i < 6; i++) stroke([i * 20, 600], [i * 20 + 15, 615]);
    key("w");
    for (let i = 0; i < 6; i++) {
      stroke([i * 20, 700], [i * 20 + 15, 700]);
      key("Enter");
    }
    const s = rt.state().drawings!;
    expect(s).toHaveLength(MAX_DRAWINGS);
    expect(s.filter((d) => d.kind === "mark")).toHaveLength(4);
  });

  it("simplify drops points near a straight line and keeps corners", () => {
    expect(simplify([[0, 0], [5, 0.5], [10, 0], [10, 10]])).toEqual([[0, 0], [10, 0], [10, 10]]);
  });
});
