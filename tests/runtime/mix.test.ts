// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { FrameMsg } from "../../src/shared/frame-protocol";
import { install } from "../../src/runtime/index";

const SCREEN = `
<main id="vc-screen">
  <div class="options">
    <div class="option" data-choice="a"><h3>Plain</h3><div data-part="header" id="ha">A header</div><div data-part="footer">A footer</div><p id="pa">text</p></div>
    <div class="option" data-choice="b"><h3>Split</h3><div data-part="header">B header</div><div data-part="footer">B footer</div></div>
    <div class="option" data-choice="c"><h3>Tabbed</h3><div data-part="header">C header</div><div data-part="only-c">C</div></div>
  </div>
</main>`;

let posted: FrameMsg[];
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
const $ = (s: string) => document.querySelector(s)!;
const use = (choice: string, part: string) => $(`[data-choice="${choice}"] [data-part="${part}"] > .vc-part-use`);

beforeEach(() => {
  document.body.className = "";
  document.body.innerHTML = SCREEN;
  posted = [];
});

describe("web/src/screen-runtime/runtime.ts mix and match", () => {
  it("adds a Use button only to parts that two or more options share", () => {
    install(document, (m) => posted.push(m));
    expect(document.querySelectorAll(".vc-part-use")).toHaveLength(5);
    expect($('[data-part="only-c"] .vc-part-use')).toBeNull();
    expect(use("a", "header").textContent).toBe("Use this header");
  });

  it("takes a part from another option without changing the pick, and toggles it back", () => {
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="b"]'));
    click(use("c", "header"));
    expect(rt.state()).toMatchObject({ choices: ["b"], mix: { header: "c" }, labels: { b: "Split", c: "Tabbed" } });
    expect(use("c", "header").getAttribute("aria-pressed")).toBe("true");
    expect($('[data-choice="c"]').classList.contains("selected")).toBe(false);
    const last = posted.filter((m) => m.type === "state").at(-1) as Extract<FrameMsg, { type: "state" }>;
    expect(last.summary).toBe("Picked: Split · header from Tabbed");
    // Another option's header replaces it: one source per part.
    click(use("a", "header"));
    expect(rt.state().mix).toEqual({ header: "a" });
    click(use("a", "header"));
    expect(rt.state().mix).toBeUndefined();
    expect(posted.some((m) => m.type === "event" && m.event.type === "mix")).toBe(true);
  });

  it("drops a part taken from the option that is picked anyway", () => {
    const rt = install(document, (m) => posted.push(m));
    click(use("b", "footer"));
    expect(rt.state().mix).toEqual({ footer: "b" });
    click($('[data-choice="b"]'));
    expect(rt.state().mix).toBeUndefined();
  });

  it("comments name the option and part they sit in", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.setCommentMode(true);
    click($("#ha"));
    click($("#pa"));
    expect(rt.state().comments.map(({ selector, choice, part }) => ({ selector, choice, part }))).toEqual([
      { selector: "#ha", choice: "a", part: "header" },
      { selector: "#pa", choice: "a", part: undefined },
    ]);
    expect(rt.state().labels).toEqual({ a: "Plain" });
    // The Use button is not commentable markup: clicking it in comment mode still mixes.
    click(use("b", "header"));
    expect(rt.state().comments).toHaveLength(2);
    expect(rt.state().mix).toEqual({ header: "b" });
  });

  it("apply puts the mix back, skipping parts the screen no longer has", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.apply({ choices: ["a"], mix: { header: "c", footer: "c", gone: "b", bad: 3 } });
    expect(rt.state().mix).toEqual({ header: "c" });
    expect(use("c", "header").classList.contains("vc-part-use")).toBe(true);
    expect($('[data-choice="c"] [data-part="header"]').hasAttribute("data-vc-mixed")).toBe(true);
  });

  it("scores and a mix come back together from one scored container (the /vc:suggest screen)", () => {
    document.body.innerHTML = `
<main id="vc-screen">
  <div class="options" data-criteria="Effort, Risk">
    <div class="option" data-choice="a"><h3>Cache</h3><div data-part="storage">Memory</div><div data-part="rollout">Flag</div></div>
    <div class="option" data-choice="b"><h3>Table</h3><div data-part="storage">SQLite</div><div data-part="rollout">All at once</div></div>
  </div>
</main>`;
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="b"] [aria-label="Effort for b"] [data-vc-score="2"]'));
    click($('[data-choice="b"]'));
    click(use("a", "rollout"));
    expect(rt.state()).toMatchObject({ choices: ["b"], scores: { b: { Effort: 2 } }, mix: { rollout: "a" } });
  });
});
