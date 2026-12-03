// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { FrameMsg } from "../../web/src/frame-protocol";
import { install } from "../../web/src/screen-runtime/runtime";

const SCREEN = `
<main id="vc-screen">
  <div class="options" data-criteria="Effort, Clarity, Effort" data-scale="3">
    <div class="option" data-choice="a"><h3>Plain</h3></div>
    <div class="option" data-choice="b"><h3>Split</h3></div>
  </div>
  <div class="options"><div class="option" data-choice="x"><h3>No scores</h3></div></div>
</main>`;

let posted: FrameMsg[];
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const score = (choice: string, criterion: string, n: number) =>
  click(document.querySelector(`[data-choice="${choice}"] [aria-label="${criterion} for ${choice}"] [data-vc-score="${n}"]`)!);

beforeEach(() => {
  document.body.innerHTML = SCREEN;
  posted = [];
});

describe("web/src/screen-runtime/runtime.ts scoring matrix", () => {
  it("adds one rating row per criterion (duplicates once) at the given scale, only under data-criteria", () => {
    install(document, (m) => posted.push(m));
    expect(document.querySelectorAll('[data-choice="a"] .vc-score-row')).toHaveLength(2);
    expect(document.querySelectorAll('[data-choice="a"] .vc-score-row:first-child .vc-score')).toHaveLength(3);
    expect(document.querySelector('[data-choice="x"] .vc-scores')).toBeNull();
  });

  it("scoring never picks the option; totals and the summary follow; clicking the same score clears it", () => {
    const rt = install(document, (m) => posted.push(m));
    score("a", "Effort", 2);
    score("a", "Clarity", 3);
    score("b", "Effort", 1);
    expect(rt.state()).toMatchObject({ choices: [], scores: { a: { Effort: 2, Clarity: 3 }, b: { Effort: 1 } }, labels: { a: "Plain", b: "Split" } });
    expect(document.querySelector('[data-choice="a"] .vc-score-total')!.textContent).toBe("Total 5");
    const last = posted.filter((m) => m.type === "state").at(-1) as Extract<FrameMsg, { type: "state" }>;
    expect(last.summary).toBe("2 options scored");
    expect(document.querySelector('[data-choice="a"] [aria-label="Effort for a"] [data-vc-score="2"]')!.getAttribute("aria-checked")).toBe("true");
    score("b", "Effort", 1);
    expect(rt.state().scores).toEqual({ a: { Effort: 2, Clarity: 3 } });
  });

  it("apply puts scores back and skips unknown options, criteria and out-of-scale values", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.apply({ scores: { a: { Effort: 3, Clarity: 4, Speed: 2 }, z: { Effort: 1 }, b: { Clarity: 1.5 } } });
    expect(rt.state().scores).toEqual({ a: { Effort: 3 } });
  });
});
