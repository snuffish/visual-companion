/**
 * /vc:testgap's screens on the fixture repo (`tests/fixtures/testgap-repo`), in the markup its SKILL.md
 * asks for: a heat map (lanes `l-…`, boxes `n-…` with a risk class, `_shared/graph.md`), then gap
 * cards `g<k>` with Write / Later / Skip (`_shared/cards.md`). The e2e and the docs screenshots use them.
 */

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export const TESTGAP_STYLE = `<style>
  .wf-lanes{display:grid;grid-template-columns:repeat(3,1fr);gap:0;border:1px solid var(--border);border-radius:8px;overflow:hidden}
  .wf-lane{background:var(--bg-secondary);color:var(--text-primary);padding:10px;border-right:1px solid var(--border);min-height:140px}
  .wf-lane:last-child{border-right:0}
  .wf-lane h3{margin:0 0 8px;font-size:13px;color:var(--text-secondary);font-family:ui-monospace,monospace}
  .wf-box{border:1px solid var(--border);border-left-width:6px;border-radius:6px;padding:8px 10px;margin:0 0 8px;font-size:13px;background:#fff;color:#1d1d1f}
  .wf-box code{font-size:12px;font-weight:600}
  .wf-box .wf-nums{display:block;margin-top:4px;color:#555;font-size:12px}
  .wf-risk-high{border-left-color:#d93025;background:#fdecea}
  .wf-risk-mid{border-left-color:#f29900;background:#fef7e0}
  .wf-risk-low{border-left-color:#1e8e3e;background:#e6f4ea}
  .wf-legend{display:flex;gap:14px;font-size:12px;margin:8px 0 14px;color:var(--text-secondary)}
  .wf-legend span{display:inline-flex;align-items:center;gap:6px}
  .wf-legend i{display:inline-block;width:12px;height:12px;border-radius:3px}
  .wf-card{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:0 0 14px}
  .wf-card h3.wf-title{margin:0 0 6px;font-size:15px}
  .wf-card p,.wf-card li{font-size:13px;margin:4px 0}
  .wf-card ul{margin:4px 0;padding-left:20px}
  .wf-card pre{font-family:ui-monospace,monospace;font-size:12px;white-space:pre;overflow-x:auto;margin:6px 0;background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:6px;padding:6px 10px}
  .wf-card .options{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .wf-note{display:block;margin-top:8px;font-size:13px}
  .wf-note textarea{width:100%;box-sizing:border-box}
</style>`;

export type Risk = "high" | "mid" | "low";
export type Box = { id: string; lane: string; path: string; covered: string; commits: number; fixes: number; risk: Risk; score: number };

/** Step 2, `testgap-<slug>-map.html`: one lane per folder, one box per file, coloured by risk. */
export function mapScreen(area: string, lanes: string[], boxes: Box[], top: string): string {
  const box = (b: Box) =>
    `<div class="wf-box wf-risk-${b.risk}" id="${b.id}"><code>${esc(b.path)}</code><span class="wf-nums">${b.covered} · ${b.commits} commits, ${b.fixes} ${b.fixes === 1 ? "fix" : "fixes"} · risk ${b.score.toFixed(1)}</span></div>`;
  return `${TESTGAP_STYLE}
<h2>Test gaps in ${esc(area)}</h2>
<p class="subtitle">Comment on a box to skip it ("generated", "dead code") or to say it matters.</p>
<div class="recommend"><b>My recommendation: start with these.</b> ${top}</div>
<div class="wf-legend"><span><i style="background:#d93025"></i>High risk</span><span><i style="background:#f29900"></i>Medium</span><span><i style="background:#1e8e3e"></i>Low</span><span>risk = (commits + fixes) × (1 − coverage), last 6 months</span></div>
<div class="wf-lanes">
${lanes.map((l) => `<section class="wf-lane" id="l-${l}"><h3>${esc(area)}/${l}/</h3>\n${boxes.filter((b) => b.lane === l).map(box).join("\n")}\n</section>`).join("\n")}
</div>`;
}

export type Gap = { k: number; file: string; numbers: string; untested: string[]; sketch: string; target: string; rec: "write" | "later" | "skip" };

const option = (value: string, letter: string, title: string, body: string, rec: boolean) =>
  `<div class="option" data-choice="${value}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ' <span class="recommended" data-confidence="medium">Recommended</span>' : ""}</h3><p>${body}</p></div></div>`;

const gapCard = (g: Gap) => `
<section class="wf-card" id="g${g.k}">
  <h3 class="wf-title">g${g.k}. <code>${esc(g.file)}</code></h3>
  <p>${g.numbers}</p>
  <p><b>Untested:</b></p>
  <ul>${g.untested.map((u) => `<li>${u}</li>`).join("")}</ul>
  <p><b>Test sketch</b>, in <code>${esc(g.target)}</code>:</p>
  <pre>${esc(g.sketch)}</pre>
  <div class="options">
    ${option(`g${g.k}-write`, "W", "Write", "Write this test next.", g.rec === "write")}
    ${option(`g${g.k}-later`, "L", "Later", "Keep it in the record.", g.rec === "later")}
    ${option(`g${g.k}-skip`, "S", "Skip", "Not worth a test; say why.", g.rec === "skip")}
  </div>
  <label class="wf-note">Note<textarea name="g${g.k}-note" rows="1"></textarea></label>
</section>`;

/** Step 3, `testgap-<slug>-p<n>.html`: up to 15 gap cards in risk order. */
export const gapsPage = (n: number, of: number, why: string, gaps: Gap[]) => `${TESTGAP_STYLE}
<h2>Gaps, page ${n} of ${of}</h2>
<p class="subtitle">Pick per card. A card with no pick takes the recommended one.</p>
<div class="recommend"><b>My recommendation: write g1 and g2.</b> ${why}</div>
${gaps.map(gapCard).join("\n")}`;

// The fixture's gaps, with sketches in the style of tests/cart.test.js (vitest, describe/it, relative imports).
export const DISCOUNT_SKETCH = `import { describe, expect, it } from "vitest";
import { bulkDiscount, percentOff } from "../src/orders/discount.js";

describe("discount", () => {
  it("gives 15 from 100 items, 5 from 10, else 0", () => {
    expect(bulkDiscount(100)).toBe(15);
    expect(bulkDiscount(10)).toBe(5);
    expect(bulkDiscount(9)).toBe(0);
  });
  it("rounds a percent off to whole cents", () => {
    expect(percentOff(999, 10)).toBe(899);
  });
});`;

export const CART_SKETCH = `import { applyCoupon, removeItem } from "../src/orders/cart.js";

it("takes a percent coupon off, rounded", () => {
  expect(applyCoupon(2450, { kind: "percent", value: 10 })).toBe(2205);
});
it("never goes below zero with a fixed coupon", () => {
  expect(applyCoupon(500, { kind: "fixed", value: 800 })).toBe(0);
});
it("removes every row of a sku", () => {
  expect(removeItem([{ sku: "mug" }, { sku: "pen" }], "mug")).toEqual([{ sku: "pen" }]);
});`;

// The fixture's map and gaps, as the e2e computes them from its coverage JSON and git history.
export const MAP_LANES = ["orders", "shared", "generated"];
export const MAP_TOP = "<code>cart.js</code> (two fixes, 1 of 5 lines covered), <code>discount.js</code> (a fix, never loaded by a test), then <code>schema.js</code>, which looks generated.";
export const BOXES: Box[] = [
  { id: "n-cart", lane: "orders", path: "src/orders/cart.js", covered: "1 / 5 lines covered", commits: 4, fixes: 2, risk: "high", score: 4.8 },
  { id: "n-discount", lane: "orders", path: "src/orders/discount.js", covered: "no coverage", commits: 3, fixes: 1, risk: "high", score: 4 },
  { id: "n-schema", lane: "generated", path: "src/generated/schema.js", covered: "no coverage", commits: 2, fixes: 0, risk: "mid", score: 2 },
  { id: "n-format", lane: "shared", path: "src/shared/format.js", covered: "1 / 1 lines covered", commits: 2, fixes: 0, risk: "low", score: 0 },
];
export const GAPS_WHY = "Both have bug fixes in the last six months and almost no coverage. <code>schema.js</code> is left out: you marked it generated.";
export const GAPS: Gap[] = [
  {
    k: 1,
    file: "src/orders/cart.js",
    numbers: "Risk 4.8: 4 commits, 2 fixes, 1 of 5 lines covered.",
    untested: ["<code>applyCoupon</code> (line 6)", "<code>removeItem</code> (line 12)", "the if on line 7", "the cond-expr on line 9"],
    sketch: CART_SKETCH,
    target: "tests/cart.test.js",
    rec: "write",
  },
  { k: 2, file: "src/orders/discount.js", numbers: "Risk 4.0: 3 commits, 1 fix, never loaded by a test.", untested: ["<code>percentOff</code>", "<code>bulkDiscount</code> (exported; no coverage data)"], sketch: DISCOUNT_SKETCH, target: "tests/discount.test.js", rec: "write" },
];
