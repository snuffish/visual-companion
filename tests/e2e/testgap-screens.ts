/**
 * /vc:testgap's screens on the fixture repo (`tests/fixtures/testgap-repo`), in the markup its SKILL.md
 * asks for: the heat map (lanes `l-…`, one box `n-…` per file coloured by risk = churn × (1 − coverage))
 * and gap cards `g<k>` with Write / Later / Skip (`_shared/cards.md`). The e2e and the docs screenshots
 * both use them; the e2e checks that FILES is what the skill's own commands give on the fixture.
 */

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export const TESTGAP_STYLE = `<style>
  .wf-lanes{display:grid;grid-template-columns:repeat(3,1fr);gap:0;border:1px solid var(--border);border-radius:8px;overflow:hidden}
  .wf-lane{background:var(--bg-secondary);color:var(--text-primary);padding:10px;border-right:1px solid var(--border);min-height:140px}
  .wf-lane:last-child{border-right:0}
  .wf-lane h3{margin:0 0 8px;font-size:13px;color:var(--text-secondary);font-family:ui-monospace,monospace}
  .wf-box{color:#1d1d1f;border:1px solid rgba(0,0,0,.18);border-radius:6px;padding:6px 8px;margin:0 0 8px;font-size:12px;line-height:1.45}
  .wf-box code{font-size:12px;font-weight:600}
  .wf-box .wf-gen{font-size:11px;background:#1d1d1f;color:#fff;border-radius:4px;padding:0 4px;margin-left:4px}
  .wf-more{background:#fff;color:#6e6e73;border:1px dashed rgba(0,0,0,.25);border-radius:6px;padding:6px 8px;font-size:12px}
  .wf-legend{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-secondary);margin:10px 0 0}
  .wf-scale{display:inline-block;width:160px;height:10px;border-radius:5px;border:1px solid rgba(0,0,0,.18);background:linear-gradient(90deg,hsl(24 90% 96%),hsl(24 90% 60%))}
  .wf-card{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:0 0 14px}
  .wf-card h3.wf-title{margin:0 0 6px;font-size:15px}
  .wf-card p,.wf-card li{font-size:13px;margin:4px 0}
  .wf-card ul{margin:4px 0;padding-left:18px}
  .wf-card pre{font-family:ui-monospace,monospace;font-size:12px;white-space:pre;overflow-x:auto;margin:6px 0;background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:6px;padding:6px 10px}
  .wf-card .options{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .wf-note{display:block;margin-top:8px;font-size:13px}
  .wf-note textarea{width:100%;box-sizing:border-box}
</style>`;

/** One source file on the map: its coverage, its six months of churn, and its risk. */
export type HeatFile = { id: string; lane: string; path: string; covered: number; total: number; commits: number; churn: number; fixes: number; generated?: boolean };

/** Line coverage as 0..1, from `covered / total` of the summary's `lines`. */
export const coverage = (f: HeatFile) => (f.total ? f.covered / f.total : 0);
/** churn × (1 − coverage), rounded to two decimals. */
export const risk = (f: HeatFile) => Math.round(f.churn * (1 - coverage(f)) * 100) / 100;

/** Background for a box: neutral at 0, a strong warm colour for the riskiest file. */
const heat = (r: number, max: number) => `hsl(24 90% ${Math.round(96 - 36 * (max ? r / max : 0))}%)`;

const box = (f: HeatFile, max: number) => {
  const r = risk(f);
  const pct = Math.round(coverage(f) * 100);
  return `<div class="wf-box" id="${f.id}" data-risk="${r}" style="background:${heat(r, max)}">
  <code>${esc(f.path.split("/").pop()!)}</code>${f.generated ? '<span class="wf-gen">generated</span>' : ""}<br>
  ${f.covered} / ${f.total} lines covered (${pct}%)<br>
  ${f.commits} commit${f.commits === 1 ? "" : "s"}, ${f.churn} lines changed${f.fixes ? `, ${f.fixes} fix${f.fixes === 1 ? "" : "es"}` : ""}<br>
  risk ${r}
</div>`;
};

/** Step 2, `testgap-<area>-map.html`: a lane per folder, a box per risky file, risk-0 files folded. */
export function mapScreen(area: string, lanes: string[], files: HeatFile[], since: string, why: string[], note = ""): string {
  const max = Math.max(...files.map(risk));
  const lane = (l: string) => {
    const mine = files.filter((f) => f.lane === l);
    const hot = mine.filter((f) => risk(f) > 0).sort((a, b) => risk(b) - risk(a));
    const cold = mine.filter((f) => risk(f) === 0);
    return `<section class="wf-lane" id="l-${l}"><h3>${esc(area)}/${l}/</h3>
${hot.map((f) => box(f, max)).join("\n")}
${cold.length ? `<div class="wf-more" id="n-${l}-more">+${cold.length} with no risk: ${cold.map((f) => `<code>${esc(f.path.split("/").pop()!)}</code>`).join(", ")}</div>` : ""}
</section>`;
  };
  return `${TESTGAP_STYLE}
<h2>Where tests are missing in ${esc(area)}/</h2>
<p class="subtitle">Comment on a box to skip it ("generated", "dead code") or to say it matters; the gaps follow from the map.</p>
<div class="recommend"><b>My recommendation: test these first.</b><ol>${why.map((w) => `<li>${w}</li>`).join("")}</ol>${note ? `<p>${note}</p>` : ""}</div>
<div class="wf-lanes">
${lanes.map(lane).join("\n")}
</div>
<div class="wf-legend"><span>risk 0</span><span class="wf-scale"></span><span>risk ${max}</span><span>· risk = lines changed × (1 − line coverage) · changes since ${esc(since)}</span></div>`;
}

export type GapCard = { k: number; file: HeatFile; untested: string[]; sketch: string; testFile: string; rec: "write" | "later" };

const option = (value: string, letter: string, title: string, body: string, rec: boolean) =>
  `<div class="option" data-choice="${value}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ' <span class="recommended" data-confidence="medium">Recommended</span>' : ""}</h3><p>${body}</p></div></div>`;

/** One gap card: the file, what is untested, a test sketch in the repo's style, and where it goes. */
export const gapCard = (c: GapCard) => `
<section class="wf-card" id="g${c.k}">
  <h3 class="wf-title">g${c.k}. <code>${esc(c.file.path)}</code></h3>
  <p>Risk ${risk(c.file)} · ${c.file.covered} / ${c.file.total} lines covered · ${c.file.churn} lines changed in ${c.file.commits} commit${c.file.commits === 1 ? "" : "s"}${c.file.fixes ? `, ${c.file.fixes} fix${c.file.fixes === 1 ? "" : "es"}` : ""}</p>
  <p><b>Untested:</b></p>
  <ul>${c.untested.map((u) => `<li>${u}</li>`).join("")}</ul>
  <p><b>Test sketch</b>, in <code>${esc(c.testFile)}</code>:</p>
  <pre>${esc(c.sketch)}</pre>
  <div class="options">
    ${option(`g${c.k}-write`, "W", "Write", "Write this test next.", c.rec === "write")}
    ${option(`g${c.k}-later`, "L", "Later", "Keep it on the list.", c.rec === "later")}
    ${option(`g${c.k}-skip`, "S", "Skip", "Not worth a test.", false)}
  </div>
  <label class="wf-note">Note<textarea name="g${c.k}-note" rows="1"></textarea></label>
</section>`;

/** Step 3, `testgap-<area>-p<n>.html`: up to 15 gap cards in risk order. */
export const gapsPage = (n: number, of: number, why: string, cards: GapCard[]) => `${TESTGAP_STYLE}
<h2>Gaps, page ${n} of ${of}</h2>
<p class="subtitle">Mark each gap Write, Later or Skip. Writing the tests is a separate request.</p>
<div class="recommend"><b>My recommendation: write all three.</b> ${why}</div>
${cards.map(gapCard).join("\n")}`;

// The fixture: tiny-billing's src/, its coverage as vitest wrote it, and the history the e2e builds.
export const AREA = "src";
export const LANES = ["billing", "auth", "generated"];
export const FILES: HeatFile[] = [
  { id: "n-invoice", lane: "billing", path: "src/billing/invoice.js", covered: 3, total: 11, commits: 5, churn: 17, fixes: 2 },
  { id: "n-tax", lane: "billing", path: "src/billing/tax.js", covered: 4, total: 6, commits: 2, churn: 5, fixes: 1 },
  { id: "n-format", lane: "billing", path: "src/billing/format.js", covered: 3, total: 3, commits: 0, churn: 0, fixes: 0 },
  { id: "n-session", lane: "auth", path: "src/auth/session.js", covered: 0, total: 5, commits: 2, churn: 10, fixes: 1 },
  { id: "n-token", lane: "auth", path: "src/auth/token.js", covered: 7, total: 7, commits: 1, churn: 7, fixes: 0 },
  { id: "n-schema", lane: "generated", path: "src/generated/schema.js", covered: 0, total: 6, commits: 1, churn: 18, fixes: 0, generated: true },
];
const file = (id: string) => FILES.find((f) => f.id === id)!;

export const MAP_WHY = [
  "<code>invoice.js</code>: 17 lines changed in 5 commits, 2 of them fixes, and 27% covered. Discounts and credit notes have no test.",
  "<code>session.js</code>: no test at all, and its last change was a fix to refresh after expiry.",
  "<code>tax.js</code>: covered for Swedish VAT only; reverse charge and an unknown region are not.",
];
export const MAP_NOTE = "I left out <code>schema.js</code>, the riskiest box: its header says it is generated.";

/** The gap cards after the map's send: tax.js was commented "this matters" and schema.js skipped. */
export const GAPS: GapCard[] = [
  {
    k: 1,
    file: file("n-tax"),
    untested: ["<code>reverseCharge</code> (line 9), and both sides of <code>if (buyer.vatId &amp;&amp; buyer.region !== \"se\")</code> (line 10)", "<code>if (rate === undefined) throw</code> (line 5): an unknown region"],
    sketch: `import { describe, expect, it } from "vitest";
import { reverseCharge, taxFor } from "../src/billing/tax.js";

describe("taxFor", () => {
  it("throws for a region with no rate", () => {
    expect(() => taxFor(1000, "xx")).toThrow("no tax rate for xx");
  });
});

describe("reverseCharge", () => {
  it("charges no VAT to an EU business outside Sweden", () => {
    expect(reverseCharge(1000, { vatId: "DE1", region: "de" })).toBe(0);
  });
  it("charges Swedish VAT inside Sweden", () => {
    expect(reverseCharge(1000, { vatId: "SE1", region: "se" })).toBe(250);
  });
});`,
    testFile: "tests/tax.test.js (new)",
    rec: "write",
  },
  {
    k: 2,
    file: file("n-invoice"),
    untested: ["<code>applyDiscount</code> (line 10): no code, <code>PCT</code>, <code>OFF</code> and an unknown code (lines 11–14)", "<code>creditNote</code> (line 17): paid and unpaid (line 18)", "<code>renderInvoice</code> (line 22)"],
    sketch: `import { applyDiscount, creditNote } from "../src/billing/invoice.js";

describe("applyDiscount", () => {
  it("takes a percentage or a fixed amount off, never below 0", () => {
    expect(applyDiscount(1000, "PCT10")).toBe(900);
    expect(applyDiscount(1000, "OFF2000")).toBe(0);
  });
  it("throws for an unknown code", () => {
    expect(() => applyDiscount(1000, "FREE")).toThrow("unknown discount FREE");
  });
});

describe("creditNote", () => {
  it("negates a paid invoice and voids an unpaid one", () => {
    expect(creditNote({ paid: true, totalCents: 500 }, "r").totalCents).toBe(-500);
    expect(creditNote({ paid: false, totalCents: 500 }, "r")).toMatchObject({ totalCents: 0, voided: true });
  });
});`,
    testFile: "tests/invoice.test.js",
    rec: "write",
  },
  {
    k: 3,
    file: file("n-session"),
    untested: ["<code>startSession</code> (line 3), <code>isExpired</code> (line 7)", "<code>refresh</code> (line 11): an expired session and a live one (line 12)"],
    sketch: `import { describe, expect, it } from "vitest";
import { isExpired, refresh, startSession } from "../src/auth/session.js";

describe("session", () => {
  it("expires after 30 minutes and cannot be refreshed then", () => {
    const s = startSession(1, 0);
    expect(isExpired(s, 30 * 60 * 1000)).toBe(true);
    expect(refresh(s, 30 * 60 * 1000)).toBeNull();
  });
  it("moves the expiry of a live session", () => {
    expect(refresh(startSession(1, 0), 1000).expiresAt).toBe(1000 + 30 * 60 * 1000);
  });
});`,
    testFile: "tests/session.test.js (new)",
    rec: "write",
  },
];
export const GAPS_WHY = "Each is small and covers a function with no test; <code>g1</code> first, since you said tax matters.";
