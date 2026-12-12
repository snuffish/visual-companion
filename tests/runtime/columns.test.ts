// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askedLayout, installColumns } from "../../src/runtime/columns";
import { install } from "../../src/runtime/index";
import type { FrameMsg } from "../../src/shared/frame-protocol";

const SCREEN = `<main id="vc-screen"><div class="options">
  <div class="option" data-choice="a"><div class="letter">A</div><div class="content">
    <h3>Dock</h3><p>A drawer.</p><div id="mock" style="width: 50%">mockup</div><div id="small">tag</div>
  </div><div class="vc-scores" id="scores"></div></div>
</div></main>`;

const html = () => document.documentElement;
const el = (id: string) => document.getElementById(id)!;
const columns = () => html().classList.contains("vc-columns");

beforeEach(() => {
  document.body.innerHTML = SCREEN;
  html().className = "";
  // jsdom has no layout: the row view gives the mockup 900px and the tag 40px; a column has 300px of room.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const width = this.id === "small" ? 40 : columns() ? 300 : 900;
    return { width, height: 10, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 10, toJSON: () => ({}) } as DOMRect;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("content") ? 300 : 1200;
  });
});

afterEach(() => vi.restoreAllMocks());

describe("options layout", () => {
  it("columns adds vc-columns and scales nothing", () => {
    const relayout = vi.fn();
    installColumns(document, relayout).set("columns");
    expect(columns()).toBe(true);
    expect(document.querySelectorAll("[data-vc-scaled]")).toHaveLength(0);
    expect(relayout).toHaveBeenCalled();
  });

  it("scaled lays a wide part out at its row width and zooms it into the column; text, narrow parts and vc's own stay", () => {
    installColumns(document, () => {}).set("scaled");
    expect(columns()).toBe(true);
    const mock = el("mock");
    expect(mock.style.width).toBe("900px");
    expect(mock.style.maxWidth).toBe("none");
    expect(Number(mock.style.zoom)).toBeCloseTo(300 / 900);
    for (const sel of ["h3", "p", "#small", "#scores"]) expect(document.querySelector(sel)!.hasAttribute("data-vc-scaled")).toBe(false);
  });

  it("a screen asks for a layout with data-layout on an .options; anything else asks for none", () => {
    const at = (attr: string) => {
      document.body.innerHTML = `<main id="vc-screen"><div class="options"></div><div class="options" ${attr}></div></main>`;
      return askedLayout(document.body);
    };
    expect(at(`data-layout="scaled"`)).toBe("scaled");
    expect(at(`data-layout=" Columns "`)).toBe("columns");
    expect(at(`data-layout="grid"`)).toBeNull();
    expect(at("")).toBeNull();
  });

  it("the runtime tells the pane the asked layout when it loads, and says nothing when none is asked", () => {
    const sent = (html: string) => {
      document.body.innerHTML = html;
      const posted: FrameMsg[] = [];
      install(document, (m) => posted.push(m));
      return posted.filter((m) => m.type === "layout");
    };
    expect(sent(`<main id="vc-screen"><div class="options" data-layout="scaled"><div class="option" data-choice="a"><h3>A</h3></div></div></main>`)).toEqual([
      { vc: "screen", type: "layout", layout: "scaled" },
    ]);
    expect(sent(SCREEN)).toEqual([]);
  });

  it("back to rows puts the screen's own inline styles back", () => {
    const c = installColumns(document, () => {});
    c.set("scaled");
    c.set(null);
    expect(columns()).toBe(false);
    expect(el("mock").style.width).toBe("50%");
    expect(el("mock").style.zoom).toBe("");
    expect(el("mock").hasAttribute("data-vc-scaled")).toBe(false);
  });
});
