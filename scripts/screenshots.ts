/**
 * Regenerates the images in docs/images: runs the real server and web client on canned data
 * (no Claude session, no token) and captures each state in headless Chrome.
 *
 *   npm run build && npm run docs:screenshots
 *
 * Set CHROME to the browser binary when it is not /usr/bin/google-chrome-stable.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Page } from "playwright-core";
import { newSecret } from "../src/server/http/auth.js";
import { AppServer } from "../src/server/http/http.js";
import { Hub, type HubOptions } from "../src/server/session/hub.js";
import type { DecisionRecord } from "../src/server/decisions/records.js";
import { SessionFiles } from "../src/server/session/session-files.js";
import { saveSkillRecord } from "../src/server/decisions/skill-records.js";
import { screenNavSession } from "./screen-nav-data.js";
import { evidenceScreen, HYPOTHESES } from "../tests/e2e/debug-screens.js";
import { LANES, ROUTE_WHY, routeScreen, STOPS, stopsPage, tourCards } from "../tests/e2e/onboard-screens.js";
import * as testgap from "../tests/e2e/testgap-screens.js";
import { CAUSES_REC, causesScreen, FACTORS, INCIDENT, TITLE, timelineEvents, timelineScreen } from "../tests/e2e/postmortem-screens.js";
import { batches, CARD_INFO, packages, packagesPage, planScreen, type Outdated } from "../tests/e2e/upgrade-screens.js";
import { FINDINGS, FINDINGS_WHY, findingsScreen, fixtureModel, MAP_WHY as CIRCUIT_MAP_WHY, mapScreen as circuitMap } from "../tests/e2e/circuit-screens.js";
import { BLOCKS_WHY, blocksScreen, briefScreen, designModel, FIXTURE_ENV, FIXTURE_NEW, newMapScreen, PARTS_WHY, partsScreen, SCHEMATIC } from "../tests/e2e/circuit-new-screens.js";
import { CHANGES,CHANGES_WHY, changesScreen, LANES as SCHEMA_LANES, MAP_WHY as SCHEMA_WHY, mapScreen as schemaMap, TABLES } from "../tests/e2e/schema-screens.js";
import { execFileSync, spawnSync } from "node:child_process";
import { CHECK, IDEAS, IDEAS_WHY, ideasScreen } from "../tests/e2e/perf-screens.js";
import { atPort, checkBoard, CHECKS, DESIGN_WHY, DESIGNS, FIRST_RUN, LABELS, optionsScreen, RESOURCE } from "../tests/e2e/api-screens.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "docs", "images");
mkdirSync(out, { recursive: true });

const HEADERS = `
<div class="recommend"><b>My recommendation: B.</b> The split header keeps the save action in reach on long forms and matches the existing toolbar. It costs one extra row on small screens.</div>
<div class="options">
  <div class="option" data-choice="a"><div class="letter">A</div><div class="content"><h3>Plain title</h3><p>Title and breadcrumb only. Actions live at the bottom of the form.</p>
    <div class="wf-head" style="background:#fff;color:#222;border:1px solid #ccc;padding:12px;border-radius:6px"><small style="color:#888">Settings / Account</small><div style="font-size:18px;font-weight:600">Account</div></div></div></div>
  <div class="option" data-choice="b"><div class="letter">B</div><div class="content"><h3>Split header <span class="recommended">Recommended</span></h3><p>Title on the left, Save and Cancel on the right, sticky while scrolling.</p>
    <div class="wf-head" style="background:#fff;color:#222;border:1px solid #ccc;padding:12px;border-radius:6px;display:flex;justify-content:space-between;align-items:center"><div style="font-size:18px;font-weight:600">Account</div><div><span style="border:1px solid #999;padding:4px 10px;border-radius:4px;margin-right:6px">Cancel</span><span style="background:#2b6cb0;color:#fff;padding:4px 10px;border-radius:4px">Save</span></div></div></div></div>
  <div class="option" data-choice="c"><div class="letter">C</div><div class="content"><h3>Tabbed header</h3><p>Title above a tab row for Profile, Security and Billing.</p>
    <div class="wf-head" style="background:#fff;color:#222;border:1px solid #ccc;padding:12px;border-radius:6px"><div style="font-size:18px;font-weight:600">Account</div><div style="margin-top:8px;display:flex;gap:16px;font-size:13px"><b style="border-bottom:2px solid #2b6cb0">Profile</b><span>Security</span><span>Billing</span></div></div></div></div>
</div>
<div class="section"><div class="label">Header height</div><input type="range" name="header_height" min="48" max="96" value="64" data-unit="px"></div>
<div class="section"><div class="label">Anything else?</div><textarea name="notes" placeholder="Optional note for Claude"></textarea></div>`;

/** The headers screen with its copy marked editable: titles and the Save label. */
const HEADERS_EDITABLE = HEADERS.replace(
  '<span style="background:#2b6cb0;color:#fff;padding:4px 10px;border-radius:4px">Save</span>',
  '<span id="b-save" data-editable style="background:#2b6cb0;color:#fff;padding:4px 10px;border-radius:4px">Save</span>',
).replace(/<div style="font-size:18px;font-weight:600">Account<\/div>/g, '<div data-editable style="font-size:18px;font-weight:600">Account</div>');

/** A settings header drawn with design tokens, so the Tokens panel has something to change. */
const TOKENS = `
<style data-tokens>
:root {
  --accent: #2b6cb0; /* color */
  --surface: #ffffff; /* color */
  --radius: 6px; /* length */
  --pad: 12px; /* length */
  --font: system-ui, sans-serif; /* font */
}
</style>
<style>
.wf-card { background: var(--surface); color: #222; border: 1px solid #d0d4da; border-radius: var(--radius); padding: var(--pad); font-family: var(--font); }
.wf-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.wf-title { font-size: 18px; font-weight: 600; }
.wf-save { background: var(--accent); color: #fff; border-radius: var(--radius); padding: 6px 14px; }
.wf-ghost { border: 1px solid #999; border-radius: var(--radius); padding: 6px 14px; }
.wf-tabs { margin-top: 10px; display: flex; gap: 16px; font-size: 13px; }
.wf-tabs b { border-bottom: 2px solid var(--accent); }
.vc-theme-dark body { background: #1c1c1e; }
.vc-theme-dark h2 { color: #f5f5f7; }
.vc-theme-dark .wf-card { --surface: #2c2c2e; color: #f5f5f7; border-color: #48484a; }
@media (max-width: 500px) { .wf-row { flex-direction: column; align-items: stretch; } }
</style>
<h2>Account header: tune the look</h2>
<p class="subtitle">Change the accent, corners and padding in Tokens; try it at phone width and in dark.</p>
<div class="wf-card">
  <div class="wf-row"><div class="wf-title">Account</div><div class="wf-row"><span class="wf-ghost">Cancel</span><span class="wf-save">Save changes</span></div></div>
  <div class="wf-tabs"><b>Profile</b><span>Security</span><span>Billing</span></div>
</div>`;

const RANK = `
<h2>Which widgets matter most on the dashboard?</h2>
<p class="subtitle">Drag to reorder. The mockup on the right follows the order.</p>
<div class="split">
  <ol data-rank="widgets"><li>Open tickets</li><li>Approvals</li><li>Recent activity</li><li>Team load</li></ol>
  <div class="mockup"><div class="mockup-header">Dashboard</div><div class="mockup-body" style="display:flex;flex-direction:column;gap:8px;background:#f5f7fa;color:#222">
    <div class="wf-w" style="order:var(--rank-widgets-Open_tickets);background:#fff;border:1px solid #ccd;padding:10px;border-radius:6px">Open tickets</div>
    <div class="wf-w" style="order:var(--rank-widgets-Approvals);background:#fff;border:1px solid #ccd;padding:10px;border-radius:6px">Approvals</div>
    <div class="wf-w" style="order:var(--rank-widgets-Recent_activity);background:#fff;border:1px solid #ccd;padding:10px;border-radius:6px">Recent activity</div>
    <div class="wf-w" style="order:var(--rank-widgets-Team_load);background:#fff;border:1px solid #ccd;padding:10px;border-radius:6px">Team load</div>
  </div></div>
</div>`;

/** The same header screen a round later: B kept, a sticky bar added, the slider moved to the right. */
const HEADERS_V2 = `
<div class="recommend"><b>Version 2 of B.</b> Save and Cancel now sit in a sticky bar, with a shadow once you scroll.</div>
<div class="options">
  <div class="option" data-choice="b"><div class="letter">B</div><div class="content"><h3>Split header, sticky <span class="recommended">Recommended</span></h3><p>Title on the left, actions on the right, a shadow under the bar while scrolling.</p>
    <div class="wf-head" style="background:#fff;color:#222;border:1px solid #ccc;padding:12px;border-radius:6px;display:flex;justify-content:space-between;align-items:center;box-shadow:0 4px 10px rgba(0,0,0,.25)"><div style="font-size:18px;font-weight:600">Account</div><div><span style="border:1px solid #999;padding:4px 10px;border-radius:4px;margin-right:6px">Cancel</span><span style="background:#2f855a;color:#fff;padding:4px 10px;border-radius:4px">Save changes</span></div></div></div></div>
  <div class="option" data-choice="b2"><div class="letter">B2</div><div class="content"><h3>Split header, compact</h3><p>The same bar at 48px, with the breadcrumb folded into the title.</p>
    <div class="wf-head" style="background:#fff;color:#222;border:1px solid #ccc;padding:6px 12px;border-radius:6px;display:flex;justify-content:space-between;align-items:center"><div style="font-size:15px;font-weight:600">Settings › Account</div><div><span style="background:#2f855a;color:#fff;padding:3px 8px;border-radius:4px">Save</span></div></div></div></div>
</div>
<div class="section"><div class="label">Header height</div><input type="range" name="header_height" min="48" max="96" value="64" data-unit="px"></div>
<div class="section"><div class="label">Anything else?</div><textarea name="notes" placeholder="Optional note for Claude"></textarea></div>`;

/** Three page layouts whose header and body are marked as parts, so the user can mix them. */
const part = (name: string, style: string, body: string) => `<div data-part="${name}" style="${style}">${body}</div>`;
const layout = (letter: string, title: string, desc: string, head: string, body: string, rec = false) => `
  <div class="option" data-choice="${letter.toLowerCase()}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ' <span class="recommended">Recommended</span>' : ""}</h3><p>${desc}</p>
    <div style="border:1px solid #ccc;border-radius:6px;background:#fff;color:#222">${head}${body}</div></div></div>`;
const MIX = `
<div class="recommend"><b>My recommendation: B.</b> Two columns keep the form short on desktop. Hover a header or body to take it from another option.</div>
<div class="options">
${layout("A", "Single column", "Everything in one column, plain title.", part("header", "padding:10px 12px;border-bottom:1px solid #ddd;font-weight:600", "Account"), part("body", "padding:12px;font-size:13px", "Name · Email · Password · Notifications"))}
${layout("B", "Two columns", "Profile left, security right, sticky save bar.", part("header", "padding:10px 12px;background:#2b6cb0;color:#fff;font-weight:600;display:flex;justify-content:space-between", "Account <span style=\"background:#fff;color:#2b6cb0;padding:0 8px;border-radius:4px\">Save</span>"), part("body", "padding:12px;font-size:13px;display:grid;grid-template-columns:1fr 1fr;gap:8px", "<span>Name · Email</span><span>Password · 2FA</span>"), true)}
${layout("C", "Tabbed", "Tabs for Profile, Security and Billing.", part("header", "padding:10px 12px;border-bottom:1px solid #ddd", "<b>Account</b><div style=\"display:flex;gap:14px;font-size:12px;margin-top:6px\"><b style=\"border-bottom:2px solid #2b6cb0\">Profile</b><span>Security</span><span>Billing</span></div>"), part("body", "padding:12px;font-size:13px", "Name · Email"))}
</div>`;

/** /vc:redesign step 2: today's page with numbered regions, pains per region, the audience and a note. */
const pain = (region: string, value: string, title: string) =>
  `<div class="option" data-choice="${region}-${value}"><div class="letter">${region.slice(1)}</div><div class="content"><h3>${title}</h3></div></div>`;
const REDESIGN_PAINS = `
<style>
  .wf-page{background:#fff;color:#222;font-size:13px}
  .wf-region{position:relative;border:2px dashed #b7c3d4;margin:8px;padding:10px 10px 10px 36px;border-radius:6px}
  .wf-num{position:absolute;left:8px;top:8px;width:20px;height:20px;border-radius:50%;background:#2b6cb0;color:#fff;font-weight:700;text-align:center;line-height:20px;font-size:12px}
  .wf-pains .options{gap:6px}
</style>
<div class="recommend"><b>My recommendation: start with 2 and 3.</b> On a long form the Save button scrolls out of view, and Delete account sits right next to it. Both come up in support tickets.</div>
<h2>What hurts on the account settings page today?</h2>
<p class="subtitle">Tick the pains per numbered region, say who uses the page, then Send.</p>
<div class="split">
  <div class="mockup"><div class="mockup-header">Account settings, today</div><div class="mockup-body wf-page">
    <div class="wf-region" id="r1"><span class="wf-num">1</span><small style="color:#888">Settings / Account</small><div style="font-size:17px;font-weight:600">Account</div></div>
    <div class="wf-region" id="r2"><span class="wf-num">2</span>Name · Email · Password · Two-factor · Notifications · Language · Time zone · Connected apps</div>
    <div class="wf-region" id="r3"><span class="wf-num">3</span><span style="background:#2b6cb0;color:#fff;padding:3px 10px;border-radius:4px">Save</span> <span style="border:1px solid #999;padding:3px 10px;border-radius:4px">Cancel</span> <span style="color:#c53030;margin-left:8px">Delete account</span></div>
  </div></div>
  <div class="wf-pains">
    <div class="label">1 · Header</div>
    <div class="options" data-multiselect>${pain("r1", "lost", "Hard to tell which settings page this is")}${pain("r1", "crumb", "Breadcrumb is noise")}</div>
    <div class="label">2 · Form</div>
    <div class="options" data-multiselect>${pain("r2", "long", "Too long to scan")}${pain("r2", "group", "Security mixed in with preferences")}</div>
    <div class="label">3 · Actions</div>
    <div class="options" data-multiselect>${pain("r3", "scroll", "Save scrolls out of view")}${pain("r3", "danger", "Delete account sits next to Save")}</div>
    <div class="section"><div class="label">Who uses this page?</div><select name="audience"><option>Every user, now and then</option><option>Admins, daily</option></select></div>
    <div class="section"><div class="label">Anything else?</div><textarea name="notes" placeholder="Optional note for Claude"></textarea></div>
  </div>
</div>`;

/** /vc:explain step 1: one lane per folder, one box per file, edges as lines (8 boxes, so under the 12-box limit). */
const EXPLAIN_LANES: { id: string; name: string; boxes: { id: string; path: string; exports: string; io: string; to: string[] }[] }[] = [
  { id: "orders", name: "orders/", boxes: [
    { id: "cart", path: "orders/cart.ts", exports: "addItem, total", io: "in 1 · out 1", to: ["price"] },
    { id: "checkout", path: "orders/checkout.ts", exports: "placeOrder", io: "in 0 · out 3", to: ["cart", "stripe", "session"] },
    { id: "price", path: "orders/price.ts", exports: "formatPrice, applyDiscount", io: "in 2 · out 1", to: ["money"] },
  ] },
  { id: "payments", name: "payments/", boxes: [
    { id: "stripe", path: "payments/stripe.ts", exports: "charge", io: "in 2 · out 0", to: [] },
    { id: "refund", path: "payments/refund.ts", exports: "refund", io: "in 0 · out 2", to: ["stripe", "price"] },
  ] },
  { id: "users", name: "users/", boxes: [
    { id: "session", path: "users/session.ts", exports: "currentUser", io: "in 2 · out 0", to: [] },
    { id: "profile", path: "users/profile.ts", exports: "updateProfile", io: "in 0 · out 1", to: ["session"] },
  ] },
  { id: "shared", name: "shared/", boxes: [{ id: "money", path: "shared/money.ts", exports: "Money, round", io: "in 1 · out 0", to: [] }] },
];
const LANE_W = 240;
const BOX = { x: 12, y: 40, w: 216, h: 86, gap: 16 };
const boxAt = (lane: number, row: number) => ({ x: lane * LANE_W + BOX.x, y: BOX.y + row * (BOX.h + BOX.gap) });
const EXPLAIN_MAP = (() => {
  const where = new Map<string, { x: number; y: number }>();
  EXPLAIN_LANES.forEach((l, i) => l.boxes.forEach((b, j) => where.set(b.id, boxAt(i, j))));
  const lanes = EXPLAIN_LANES.map(
    (l, i) => `<section id="l-${l.id}" class="wf-lane" style="left:${i * LANE_W}px"><div class="wf-lane-name">${l.name}</div></section>`,
  ).join("");
  const boxes = EXPLAIN_LANES.flatMap((l) =>
    l.boxes.map((b) => {
      const p = where.get(b.id)!;
      const chips = b.to.map((t) => `<span class="wf-chip">→ ${t}</span>`).join("");
      return `<div id="n-${b.id}" class="wf-box" style="left:${p.x}px;top:${p.y}px"><b>${b.path}</b><div class="wf-ex">${b.exports}</div><div class="wf-io">${b.io} ${chips}</div></div>`;
    }),
  ).join("");
  const edges = EXPLAIN_LANES.flatMap((l) =>
    l.boxes.flatMap((b) =>
      b.to.map((t) => {
        const [a, z] = [where.get(b.id)!, where.get(t)!];
        const right = z.x > a.x;
        const sameLane = z.x === a.x;
        const x1 = sameLane ? a.x + BOX.w - 20 : right ? a.x + BOX.w : a.x;
        const x2 = sameLane ? z.x + BOX.w - 20 : right ? z.x : z.x + BOX.w;
        const y1 = sameLane ? (z.y > a.y ? a.y + BOX.h : a.y) : a.y + BOX.h / 2;
        const y2 = sameLane ? (z.y > a.y ? z.y : z.y + BOX.h) : z.y + BOX.h / 2;
        return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" marker-end="url(#wf-head)"/>`;
      }),
    ),
  ).join("");
  return `
<style>
  .wf-map{position:relative;width:${EXPLAIN_LANES.length * LANE_W}px;height:350px;background:#fff;color:#222;font-size:12px}
  .wf-lane{position:absolute;top:0;width:${LANE_W}px;height:100%;box-sizing:border-box;border-right:1px solid #dde3ea;background:#f7f9fb}
  .wf-lane-name{padding:10px 12px;font-weight:700;color:#4a5568}
  .wf-box{position:absolute;width:${BOX.w}px;height:${BOX.h}px;box-sizing:border-box;background:#fff;border:1px solid #9fb1c7;border-radius:6px;padding:6px 8px}
  .wf-ex{color:#555;margin:2px 0}
  .wf-io{color:#777}
  .wf-chip{background:#edf2f7;border-radius:8px;padding:0 5px;margin-left:2px;color:#2d3748}
  .wf-edges{position:absolute;inset:0;pointer-events:none}
  .wf-edges line{stroke:#718096;stroke-width:1.4}
</style>
<div class="recommend"><b>What I would change:</b> move <code>orders/price.ts</code> to <code>shared/</code>, since <code>payments/refund.ts</code> imports it across the folder line; and let <code>checkout.ts</code> take the user as an argument instead of reading the session.</div>
<h2>shop-web: src/server</h2>
<p class="subtitle">Comment on a box to ask or note something; draw an arrow from a box to a lane or to another box to move it.</p>
<div class="wf-map">${lanes}${boxes}<svg class="wf-edges" width="100%" height="100%"><defs><marker id="wf-head" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L8,4L0,8z" fill="#718096"/></marker></defs>${edges}</svg></div>
<div class="section" style="margin-top:48px"><div class="label">What do you want from the refactor?</div><textarea name="goal" style="width:100%;box-sizing:border-box" placeholder="For example: payments should not reach into orders"></textarea></div>`;
})();

/** /vc:triage step 5: a page of cards in the markup of src/plugin/skills/triage/card.md. */
const TRIAGE_PAGE = `
<style>
  .wf-card{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:0 0 14px}
  .wf-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px}
  .wf-who{color:var(--text-secondary)}
  .wf-tag{background:var(--bg-tertiary);border-radius:10px;padding:1px 8px;font-size:12px}
  .wf-block{background:#fed7d7;color:#9b2c2c}
  .wf-quote{margin:6px 0;padding:4px 10px;border-left:3px solid var(--border)}
  .wf-code{font-family:ui-monospace,monospace;font-size:12px;white-space:pre;overflow-x:auto;background:#fff;border:1px solid var(--border);border-radius:6px;padding:6px 0}
  .wf-code span{display:block;padding:0 10px}
  .wf-hit{background:#fefcbf}
  .wf-reply{display:block;margin-top:8px}
  .wf-reply textarea{width:100%;box-sizing:border-box}
  .wf-card .options{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  #c2 .options{grid-template-columns:repeat(2,1fr)}
</style>
<div class="recommend"><b>My recommendation: fix t3, answer c2.</b> The null check in t3 is still missing at head and the reviewer marked it blocking; c2 is a question the PR description already answers.</div>
<p class="subtitle">Pick per card, edit the reply, comment on a code line to change the reply.</p>
<section class="wf-card" id="t3">
  <div class="wf-head"><a href="#">src/orders/cart.ts:42</a><span class="wf-who">reviewer-one</span><span class="wf-tag">Bug</span><span class="wf-tag">Still true at head</span><span class="wf-tag wf-block">Blocking</span></div>
  <blockquote class="wf-quote"><b>reviewer-one:</b> <code>item.price</code> can be null for a gift card; this throws on checkout.</blockquote>
  <pre class="wf-code"><span id="t3-L40">40  export function total(items: Item[]): number {</span><span id="t3-L41">41    return items</span><span id="t3-L42" class="wf-hit">42      .map((item) =&gt; item.price.amount * item.qty)</span><span id="t3-L43">43      .reduce((a, b) =&gt; a + b, 0);</span><span id="t3-L44">44  }</span></pre>
  <p class="wf-rec"><b>Recommendation:</b> Fix: skip items without a price, and add a test with a gift card.</p>
  <div class="options">
    <div class="option" data-choice="t3-fix"><div class="letter">F</div><div class="content"><h3>Fix <span class="recommended">Recommended</span></h3><p>Change the code; the reply waits until the fix is at the PR head.</p></div></div>
    <div class="option" data-choice="t3-reply"><div class="letter">R</div><div class="content"><h3>Reply only</h3><p>Answer without a code change.</p></div></div>
    <div class="option" data-choice="t3-skip"><div class="letter">S</div><div class="content"><h3>Skip</h3><p>No reply; the thread stays open.</p></div></div>
  </div>
  <label class="wf-reply">Reply (max 2000 characters)<textarea name="t3-text" rows="2">Good catch. total() now skips items without a price, with a gift-card test, in &lt;sha&gt;.</textarea></label>
</section>
<section class="wf-card" id="c2">
  <div class="wf-head"><a href="#">PR comment</a><span class="wf-who">reviewer-two</span><span class="wf-tag">Question</span></div>
  <blockquote class="wf-quote"><b>reviewer-two:</b> Does this change the totals shown in old orders?</blockquote>
  <p class="wf-rec"><b>Recommendation:</b> Reply: old orders store their total, so nothing changes for them.</p>
  <div class="options">
    <div class="option" data-choice="c2-reply"><div class="letter">R</div><div class="content"><h3>Reply <span class="recommended">Recommended</span></h3><p>Post an answer on the PR.</p></div></div>
    <div class="option" data-choice="c2-skip"><div class="letter">S</div><div class="content"><h3>Skip</h3><p>No reply.</p></div></div>
  </div>
  <label class="wf-reply">Reply (max 2000 characters)<textarea name="c2-text" rows="2">No: placed orders keep the total stored at checkout; only open carts are recomputed.</textarea></label>
</section>`;

/** /vc:suggest step 3: approaches as scored option cards, each with its precedent and trade-offs. */
const approach = (letter: string, title: string, what: string, precedent: string, trade: string[], wins: string, rec = false) => `
  <div class="option" data-choice="${letter.toLowerCase()}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ' <span class="recommended">Recommended</span>' : ""}</h3><p>${what}</p>
    <p style="font-size:12px"><b>Precedent:</b> ${precedent}</p><ul style="margin:4px 0 4px 18px;padding:0;font-size:12px">${trade.map((t) => `<li>${t}</li>`).join("")}</ul><p style="font-size:12px"><b>Wins when</b> ${wins}</p></div></div>`;
const SUGGEST = `
<h2>Choose how to keep cart totals right, given offline edits, optimising for no wrong total at checkout</h2>
<p class="subtitle">Pick one option. Rate them on the rating rows. Then Send. (These are whole alternatives, so there are no parts to mix.)</p>
<div class="recommend"><b>My recommendation: A.</b> The server already recomputes the total for discounts (<code>src/orders/price.ts:31</code>), so this reuses it and the client can never show a total the server would reject. It costs a round trip per cart change.</div>
<div class="options" data-criteria="Effort, Risk, Reversibility">
${approach("A", "Recompute on the server", "Each cart change returns the new total from the server.", "<code>src/orders/price.ts:31</code>", ["One source of truth", "A round trip per change"], "you trust the network more than the client.", true)}
${approach("B", "Optimistic total, reconciled", "The client computes the total and the server corrects it.", "no precedent in the code", ["Instant feedback offline", "Two price rules to keep in step"], "offline use matters more than exact totals.")}
${approach("C", "Store totals on the cart row", "Write the total to the cart table on every change.", "<code>src/orders/order.ts:12</code> (placed orders)", ["Fast reads", "A migration, and stale rows on price changes"], "carts are read far more often than changed.")}
</div>`;

/** Three panel directions, each a wide mockup drawn for full width, for the Scaled options layout. */
const panel = (body: string) =>
  `<div class="wf-app"><div class="wf-app-bar">Shop · Orders</div><div class="wf-app-body">${body}</div></div>`;
const PANEL_OPTION = (letter: string, title: string, desc: string, body: string, rec = false) => `
  <div class="option" data-choice="${letter.toLowerCase()}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ' <span class="recommended">Recommended</span>' : ""}</h3><p>${desc}</p>${panel(body)}</div></div>`;
const PANELS = `<style>
  .wf-app{background:#fff;color:#222;border:1px solid #ccc;border-radius:6px;overflow:hidden;font:13px system-ui}
  .wf-app-bar{background:#0f766e;color:#fff;padding:6px 10px}
  .wf-app-body{padding:14px;min-height:150px}
  .wf-dock{margin-top:16px;background:#1f2937;color:#ddd;padding:10px;border-radius:4px;display:flex;gap:14px}
  .wf-dock-list{width:220px;flex:none;line-height:1.7}
  .wf-side{display:flex;gap:12px}.wf-side>div:first-child{flex:1}
  .wf-inspector{width:320px;flex:none;background:#1f2937;color:#ddd;padding:10px;border-radius:4px;min-height:130px}
  .wf-pin{background:#16a34a;color:#fff;border-radius:50%;padding:0 6px;font-size:11px}
  .wf-feed{position:relative;margin:18px 0 0 auto;width:300px;background:#1f2937;color:#ddd;padding:8px 10px;border-radius:4px}
</style>
<h2>Where the agent's notes live on the page</h2>
<p class="subtitle">Three panel directions, opened in Scaled to compare them side by side. Rows shows each at full size.</p>
<div class="recommend"><b>My recommendation: A.</b> The dock matches the other dev tools and keeps the page fully visible.</div>
<div class="options" data-layout="scaled" data-criteria="Effort, Readability, Stays out of the way">
${PANEL_OPTION("A", "Bottom dock: list + detail", "A full-width drawer, notes on the left, the selected note on the right.", `Welcome back<div class="wf-dock"><div class="wf-dock-list">● Rename the checkout button<br>● Group the address fields<br>● Make the total bold</div><div>"Rename the checkout button" — a copy change in <code>CheckoutBar.tsx</code>, no layout change.</div></div>`, true)}
${PANEL_OPTION("B", "Right-side inspector", "A full-height panel docked right, like browser devtools.", `<div class="wf-side"><div>Welcome back<br><br>Your orders</div><div class="wf-inspector">Notes · 3<br><br>● Rename the checkout button<br>● Group the address fields</div></div>`)}
${PANEL_OPTION("C", "Pins on the page + compact feed", "Each note gets a pin at the element it was written on.", `Welcome back <span class="wf-pin">1</span><br><br>Your orders <span class="wf-pin">2</span><div class="wf-feed">2 notes on this page</div>`)}
</div>`;

/** Shows the first header screen and sends it with a pick, a slider value and a comment, as the user would. */
async function sendFirstRound(hub: Hub): Promise<void> {
  const shown = hub.screens.show("headers.html", HEADERS);
  const id = hub.screens.current()!.id;
  hub.screens.submit(id, {
    choices: ["b"],
    fields: { notes: "" },
    ranks: {},
    sliders: { header_height: 72 },
    comments: [{ selector: '[data-choice="b"] h3', note: "Make Save stand out more than Cancel" }],
    message: "B, but keep the bar visible while scrolling",
  });
  await shown;
}

const preview = (side: "left" | "right") => {
  const rail = `<div style="width:40px;background:#3b4252;color:#fff;padding:6px;box-sizing:border-box">&#9632;<br>&#9632;<br>&#9632;</div>`;
  const main = `<div style="flex:1;padding:8px;background:#eceff4;color:#222">Main content</div>`;
  return `<div style="display:flex;height:140px;border:1px solid #888;font-family:sans-serif;font-size:12px">${side === "left" ? rail + main : main + rail}</div>`;
};

const QUESTION = {
  questions: [
    {
      question: "Which side should the navigation rail sit on?",
      header: "Layout",
      multiSelect: false,
      options: [
        { label: "Rail left", description: "Vertical navigation rail on the left side of the screen.", preview: preview("left") },
        { label: "Rail right", description: "Vertical navigation rail on the right side of the screen.", preview: preview("right") },
      ],
    },
  ],
};

type Stage = {
  name: string;
  /** Extra Hub options, such as the repository whose decision records the stage shows. */
  hub?: () => Partial<HubOptions>;
  setup: (hub: Hub, server: AppServer) => void | Promise<void>;
  after?: (page: Page, files: SessionFiles) => Promise<void>;
  clip?: { x: number; y: number; width: number; height: number };
  /** The window size; 1440×900 when absent. */
  viewport?: { width: number; height: number };
  /** Appended to the app's URL, such as `?pointer=coarse` for the touch density. */
  query?: string;
};

/** The screen-navigation stages' session: nine screens in five topics, the last one waiting. */
const screenNav = async (hub: Hub) => {
  intro(hub, "Mock the settings page pieces", "Nine screens so far in five topics; header styles is on its third version.");
  await screenNavSession(hub);
};

/** A stand-in for the user's running app (a dev server on localhost) for the Live pane stage. */
const APP_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Account · Shop</title><style>
body{margin:0;font:15px system-ui,sans-serif;color:#1d1d1f;background:#f6f7f9}
header{background:#1d3557;color:#fff;padding:14px 24px;display:flex;justify-content:space-between;align-items:center}
header nav{display:flex;gap:18px;font-size:14px}header a{color:#dfe7f5;text-decoration:none}
main{padding:28px 24px;max-width:760px}.card{background:#fff;border:1px solid #dde1e7;border-radius:12px;padding:24px}
h1{margin:0 0 4px;font-size:24px}.sub{color:#6e6e73;margin:0 0 20px}label{display:block;font-size:13px;color:#3a3a3c;margin:14px 0 4px}
input{width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #c7ccd4;border-radius:7px;font:inherit}
.row{display:flex;gap:10px;justify-content:flex-end;margin-top:24px}.save{background:#e63946;color:#fff;border:0;border-radius:7px;padding:9px 18px;font-weight:600}
.cancel{background:#fff;border:1px solid #c7ccd4;border-radius:7px;padding:9px 18px}
</style></head><body>
<header><b>Shop admin</b><nav><a href="/">Orders</a><a href="/">Customers</a><a href="/">Account</a></nav></header>
<main><div class="card"><h1 data-source="src/pages/Account.tsx:14:7">Account</h1><p class="sub">Your profile and how customers reach you.</p>
<label>Display name<input value="Ada Lovelace"></label><label>Support email<input value="support@shop.example"></label>
<div class="row"><button class="cancel">Cancel</button><button class="save" data-inspector-relative-path="src/components/SaveButton.tsx" data-inspector-line="9" data-inspector-column="5">Save changes</button></div></div></main>
</body></html>`;

let appServer: Server | null = null;
async function startApp(): Promise<string> {
  appServer = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" });
    res.end(APP_PAGE);
  });
  await new Promise<void>((r) => appServer!.listen(0, "127.0.0.1", () => r()));
  return `http://localhost:${(appServer.address() as AddressInfo).port}/account`;
}

/** The /vc:upgrade fixture's outdated packages, as its e2e reads them. */
const upgradePkgs = () => {
  const fixture = join(root, "tests", "fixtures", "upgrade-repo");
  const outdated = JSON.parse(readFileSync(join(fixture, "canned", "npm-outdated.json"), "utf8")) as Outdated;
  return packages(outdated, (JSON.parse(readFileSync(join(fixture, "package.json"), "utf8")) as { devDependencies: Record<string, string> }).devDependencies);
};

const intro = (hub: Hub, brief: string, reply: string, tools: string[] = []) => {
  hub.setAuth("subscription");
  hub.setContext({ sessionId: "00000000-0000-4000-8000-000000000000" });
  hub.attachAgent({ sessionId: null, send: () => {}, interrupt: async () => {}, close: () => {} });
  hub.submit(brief);
  hub.setBusy(false);
  const at = Date.now();
  const chunk = (c: Record<string, unknown>) => hub.onAgentChunk({ ...c, timestamp: at } as never);
  chunk({ type: "RUN_STARTED", runId: "shot", threadId: hub.threadId });
  tools.forEach((t, i) => {
    const [name = "Read", ...rest] = t.split(" ");
    const input = { file_path: rest.join(" ") };
    chunk({ type: "TOOL_CALL_START", toolCallId: `t${i}`, toolCallName: name });
    chunk({ type: "TOOL_CALL_END", toolCallId: `t${i}`, toolCallName: name, input });
    chunk({ type: "TOOL_CALL_RESULT", toolCallId: `t${i}`, messageId: `r${i}`, content: "" });
  });
  chunk({ type: "TEXT_MESSAGE_START", messageId: "reply", role: "assistant" });
  chunk({ type: "TEXT_MESSAGE_CONTENT", messageId: "reply", delta: reply });
  chunk({ type: "TEXT_MESSAGE_END", messageId: "reply" });
  chunk({ type: "RUN_FINISHED", runId: "shot", threadId: hub.threadId, finishReason: "stop" });
};

const signal = () => new AbortController().signal;

const SETTINGS_MOCKUP = `<style>.wf-bar{display:flex;gap:12px;align-items:center;padding:14px 18px;background:#fff;color:#222;border:1px solid #ccc;border-radius:6px;font:15px system-ui}.wf-bar span{border:1px solid #999;padding:4px 10px;border-radius:4px}.wf-bar .wf-save{margin-left:auto;background:#2b6cb0;color:#fff;border-color:#2b6cb0}</style>
<div class="section"><div class="wf-bar"><b style="font-size:18px">Account</b><span class="wf-save" id="save">Save</span><span id="cancel">Cancel</span></div>
<h2>Profile</h2><p class="subtitle">Name, photo and the e-mail address other people see.</p></div>`;

/** A repository with three decision records for the account settings page: one legacy, one superseded, one active. */
function recordsRepo(): string {
  const repo = join(mkdtempSync(join(tmpdir(), "vc-shots-repo-")), "shop-web");
  const dir = join(repo, "docs", "decisions");
  mkdirSync(join(dir, "0003-account-header-v3"), { recursive: true });
  const rec = (id: string, over: Partial<DecisionRecord>): DecisionRecord => ({
    schema: 1,
    id,
    topic: "account-header",
    status: "active",
    date: "2026-12-04",
    session: null,
    mockup: { screen: "account-header.html", contractVersion: 1, path: null },
    pick: { choices: ["b"], labels: { b: "Split header" }, recommended: ["b"], followedRecommendation: true, fields: {} },
    rows: [],
    compare: null,
    code: { agreedHead: null, approvedHead: null, files: ["web/src/settings/AccountPage.tsx", "web/src/settings/account.css"] },
    ...over,
  });
  writeFileSync(join(dir, "0001-checkout-steps.md"), "# 0001. checkout-steps\n\n- **Status:** Approved\n");
  writeFileSync(join(dir, "0002-account-header-v2.json"), JSON.stringify(rec("0002", { status: "superseded", supersededBy: "0003", date: "2026-11-20", mockup: { screen: "account-header-v2.html", contractVersion: 1, path: null } })));
  writeFileSync(join(dir, "0002-account-header-v2.md"), "# 0002. account-header-v2\n\n- **Status:** Superseded by 0003\n");
  writeFileSync(
    join(dir, "0003-account-header-v3.json"),
    JSON.stringify(rec("0003", { supersedes: "0002", mockup: { screen: "account-header-v3.html", contractVersion: 2, path: "0003-account-header-v3/mockup.html" } })),
  );
  writeFileSync(
    join(dir, "0003-account-header-v3.md"),
    [
      "# 0003. account-header-v3",
      "",
      "- **Status:** Approved",
      "- **Date:** 2026-12-04",
      "- **Topic:** `account-header`",
      "- **Supersedes:** 0002",
      "- **Build approved at:** `4f2a9c1e7b30`",
      "",
      "## Decision",
      "",
      "- **Picked:** Split header (`b`)",
      "- **Recommended:** Split header (`b`) (followed)",
      "",
      "> Save stays in reach on long forms.",
      "",
      "## What was built",
      "",
      "| Region | Label | Look | Selector |",
      "| --- | --- | --- | --- |",
      "| Header | Save | light, filled, text | `#save` |",
      "| Header | Cancel | light, outline, text | `#cancel` |",
      "",
    ].join("\n"),
  );
  writeFileSync(join(dir, "0003-account-header-v3", "mockup.html"), SETTINGS_MOCKUP);
  return repo;
}

/** Two subagents started by one turn: one done with its result, one still reading files. */
function subagents(hub: Hub): void {
  const now = Date.now();
  const chunk = (c: Record<string, unknown>) => hub.onAgentChunk({ timestamp: now, ...c } as never);
  hub.setBusy(true);
  chunk({ type: "RUN_STARTED", runId: "shot", threadId: hub.threadId });
  chunk({ type: "TEXT_MESSAGE_START", messageId: "m1", role: "assistant" });
  chunk({ type: "TEXT_MESSAGE_CONTENT", messageId: "m1", delta: "I'll split the review: one agent per half." });
  chunk({ type: "TEXT_MESSAGE_END", messageId: "m1" });
  for (const [id, description, subagent_type] of [["c1", "Review the checkout flow", "general-purpose"], ["c2", "Map the account settings page", "Explore"]]) {
    const input = { description, subagent_type, prompt: "…" };
    chunk({ type: "TOOL_CALL_START", toolCallId: id, toolCallName: "Agent", parentMessageId: "m1" });
    chunk({ type: "TOOL_CALL_END", toolCallId: id, toolCallName: "Agent", input });
  }
  chunk({ type: "TOOL_CALL_RESULT", toolCallId: "c1", messageId: "r1", content: "" });
  const base = { parentId: null, background: false, summary: null, droppedSteps: 0 };
  hub.updateSubagent({
    ...base, id: "t1", toolUseId: "c1", description: "Review the checkout flow", agentType: "general-purpose", prompt: "Review **orders/checkout.ts** for double charges.", status: "completed",
    startedAt: now - 95_000, endedAt: now - 20_000, tokens: 41_200, toolUses: 14,
    result: "No double charge: `placeOrder` disables the button before `charge` runs.\n\n- `orders/checkout.ts:42` sets `pending`\n- `payments/stripe.ts:18` is idempotent on the order id",
    steps: [{ kind: "text", text: "Starting from placeOrder." }, { kind: "tool", id: "a", name: "Read", detail: "web/src/orders/checkout.ts", status: "done" }, { kind: "tool", id: "b", name: "Grep", detail: "charge\\(", status: "done" }],
  });
  hub.updateSubagent({
    ...base, id: "t2", toolUseId: "c2", description: "Map the account settings page", agentType: "Explore", prompt: "List the components of the account settings page and who renders them.", status: "running",
    startedAt: now - 48_000, endedAt: null, tokens: 18_900, toolUses: 6, result: null,
    steps: [
      { kind: "text", text: "Starting with the page component." },
      { kind: "tool", id: "x1", name: "Glob", detail: "web/src/settings/**/*.tsx", status: "done" },
      { kind: "tool", id: "x2", name: "Read", detail: "web/src/settings/AccountPage.tsx", status: "done" },
      { kind: "text", text: "The page renders **Toolbar** and three sections; checking where Toolbar comes from." },
      { kind: "tool", id: "x3", name: "Read", detail: "web/src/components/Toolbar.tsx", status: "running" },
    ],
  });
}

const STAGES: Stage[] = [
  {
    name: "screen",
    setup: (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "On screen: three header styles for the account page, with my pick marked. Drag the slider to try heights.", [
        "Read web/src/settings/AccountPage.tsx",
        "Read web/src/components/Toolbar.tsx",
      ]);
      void hub.screens.show("headers.html", HEADERS);
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="b"]').click();
      await frame.locator('input[name="header_height"]').fill("72");
    },
  },
  {
    name: "options-scaled",
    setup: (hub) => {
      intro(hub, "Show me where the agent's notes could live on the page", "On screen: three panel directions, side by side in the Scaled layout so each mockup keeps its full-width layout.");
      void hub.screens.show("agent-panels.html", PANELS);
    },
    after: async (page) => {
      await page.frameLocator("iframe").first().locator("[data-vc-scaled]").first().waitFor();
    },
  },
  {
    name: "carry",
    setup: async (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "Version 2 is on screen: B with a sticky bar, and a compact variant. Your pick and comment from the first round are carried over.");
      await sendFirstRound(hub);
      void hub.screens.show("headers-v2.html", HEADERS_V2);
      hub.contracts.save({
        screen: "profile.html",
        version: 1,
        state: "approved",
        reminded: false,
        file: "contract-profile-1.html",
        rows: [{ id: "r0", region: "Header", label: "Profile", look: "dark, text", content: "Profile", lines: 1, replaces: "", agreed: true, note: "" }],
        updatedAt: Date.now(),
      });
    },
  },
  {
    name: "compare",
    setup: async (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "Version 2 is on screen. Use Compare to see what changed since the first round.");
      await sendFirstRound(hub);
      void hub.screens.show("headers-v2.html", HEADERS_V2);
    },
    after: async (page) => {
      await page.getByRole("button", { name: "⇆ Compare" }).click();
      await page.getByRole("radio", { name: "Swipe" }).click();
      await page.getByLabel("Where the swipe line sits").fill("45");
      await page.waitForTimeout(600);
    },
  },
  {
    name: "compare-notes",
    setup: async (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "Version 2 is on screen. Compare it with the first round and leave notes on it.");
      await sendFirstRound(hub);
      void hub.screens.show("headers-v2.html", HEADERS_V2);
    },
    after: async (page) => {
      await page.getByRole("button", { name: "⇆ Compare" }).click();
      const pane = page.locator(".pane.compare");
      const after = page.frameLocator(".compare-after");
      await after.locator("h3").first().waitFor();
      await pane.getByRole("button", { name: /Comment/ }).click();
      await after.locator("h3").nth(1).click();
      await after.locator(".vc-comment textarea").fill("Keep Save on the right, as in round 1");
      await pane.getByLabel(/Message about/).fill("Closer to the first round");
      await page.waitForTimeout(400);
    },
  },
  {
    name: "live",
    setup: async (hub, server) => {
      intro(hub, "The account page feels cramped. Open it so I can point at things.", "The account page is open in the Live pane. Comment, draw or pick on it, then Send.");
      hub.live.configure({ proxy: server.live, reservedPorts: () => server.ports, askOrigin: async () => true });
      await hub.live.open(await startApp(), "claude");
    },
    after: async (page) => {
      // Opened before this page loaded: its hello carries the app, and the pane opens on the user's click.
      await page.getByRole("button", { name: /Open your app live/ }).click();
      const pane = page.locator(".pane.live");
      const app = page.frameLocator("iframe.live-frame");
      await app.locator("h1").waitFor();
      await pane.getByRole("button", { name: /Comment/ }).click();
      await app.locator(".sub").click();
      await app.locator(".vc-comment textarea").fill("Say what this page is for in one line");
      await pane.getByRole("button", { name: /Pick/ }).click();
      await app.locator(".save").click();
      await pane.getByRole("button", { name: /Picking/ }).click();
      await pane.getByLabel("Message about the app").fill("Less padding around the form");
      await page.waitForTimeout(400);
    },
  },
  {
    name: "mix",
    setup: (hub) => {
      intro(hub, "Lay out the account settings page", "Three layouts on screen. Each header and body can be taken from another option.");
      void hub.screens.show("account-layout.html", MIX);
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="b"] h3').click();
      const tabs = frame.locator('[data-choice="c"] [data-part="header"]');
      await tabs.hover();
      await tabs.locator(".vc-part-use").click();
      await frame.locator('[data-choice="a"] [data-part="body"]').hover();
    },
  },
  {
    name: "mix-combined",
    setup: (hub) => {
      intro(hub, "Lay out the account settings page", "Three layouts on screen. Each header and body can be taken from another option.");
      void hub.screens.show("account-layout.html", MIX);
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="b"] h3').click();
      const tabs = frame.locator('[data-choice="c"] [data-part="header"]');
      await tabs.hover();
      await tabs.locator(".vc-part-use").click();
      await frame.getByRole("button", { name: "Show combined" }).click();
    },
  },
  {
    name: "edit",
    setup: (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "On screen: three header styles. The titles and the Save label are editable: press Edit and reword them.");
      void hub.screens.show("headers.html", HEADERS_EDITABLE);
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="b"] h3').click();
      await page.getByRole("button", { name: "✏ Edit", exact: true }).click();
      await frame.locator("#b-save").click();
      await page.keyboard.press("End");
      await page.keyboard.type(" changes");
      await frame.locator('[data-choice="b"] [data-editable]').first().click();
      await page.keyboard.press("End");
      await page.keyboard.type(" & security");
    },
  },
  {
    name: "tokens",
    setup: (hub) => {
      intro(hub, "Make the account header feel friendlier", "The header is on screen with its colours and sizes as tokens. Tune them in Tokens; I'll build with what you send.");
      void hub.screens.show("header-look.html", TOKENS);
    },
    after: async (page) => {
      await page.getByRole("button", { name: /Tokens/ }).click();
      await page.getByLabel("--accent value").fill("#2f855a");
      await page.getByLabel("--radius value").fill("14");
      await page.getByLabel("--pad value").fill("20");
      await page.getByRole("radio", { name: "768" }).click();
    },
  },
  {
    name: "draw",
    setup: (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "On screen: three header styles. Drag a box over anything that feels off.");
      void hub.screens.show("headers.html", HEADERS);
    },
    after: async (page) => {
      await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
      const frame = page.frameLocator("iframe").first();
      const tabs = (await frame.locator('[data-choice="c"] .wf-head').boundingBox())!;
      await page.mouse.move(tabs.x - 8, tabs.y - 8);
      await page.mouse.down();
      await page.mouse.move(tabs.x + tabs.width * 0.45, tabs.y + tabs.height + 8, { steps: 6 });
      await page.mouse.up();
      await frame.locator(".vc-box-note textarea").fill("Tabs feel cramped next to the title");
      // A pen mark: a loop around option A's header and an arrow from it to option B's.
      await page.getByRole("radio", { name: "〰 Pen", exact: true }).click();
      const headA = (await frame.locator('[data-choice="a"] .wf-head').boundingBox())!;
      const headB = (await frame.locator('[data-choice="b"] .wf-head').boundingBox())!;
      const [cx, cy, rx, ry] = [headA.x + headA.width / 2, headA.y + headA.height / 2, headA.width / 2 + 10, headA.height / 2 + 10];
      await page.mouse.move(cx + rx, cy);
      await page.mouse.down();
      for (let i = 1; i <= 36; i++) await page.mouse.move(cx + rx * Math.cos((i * Math.PI) / 18), cy + ry * Math.sin((i * Math.PI) / 18));
      await page.mouse.up();
      await page.getByRole("radio", { name: "↗ Arrow", exact: true }).click();
      await page.mouse.move(cx + rx * 0.6, cy + ry + 6);
      await page.mouse.down();
      await page.mouse.move(headB.x + headB.width * 0.3, headB.y + headB.height + 10, { steps: 6 });
      await page.mouse.up();
      await frame.locator(".vc-box-note textarea").nth(1).fill("Use this header's spacing on B");
    },
  },
  {
    name: "score",
    setup: (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "Three header styles. Score each one if a single pick doesn't say enough.");
      void hub.screens.show("headers-scored.html", HEADERS.replace('<div class="options">', '<div class="options" data-criteria="Effort, Clarity, Fit">'));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      const rate = async (choice: string, criterion: string, n: number) =>
        frame.getByRole("radiogroup", { name: `${criterion} for ${choice}` }).getByRole("radio", { name: String(n) }).click();
      for (const [c, e, cl, fit] of [["a", 5, 3, 2], ["b", 3, 5, 5], ["c", 2, 4, 3]] as const) {
        await rate(c, "Effort", e);
        await rate(c, "Clarity", cl);
        await rate(c, "Fit", fit);
      }
      await page.getByLabel("Your answer").selectOption("delegate");
      await page.getByLabel("Message for the whole screen").fill("Ask the design lead: B vs C depends on the tab roadmap");
    },
  },
  {
    name: "export",
    setup: (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "Three header styles. Score each one if a single pick doesn't say enough.");
      void hub.screens.show("headers.html", HEADERS.replace('<div class="options">', '<div class="options" data-criteria="Effort, Clarity, Fit">'));
    },
    after: async (page, files) => {
      const frame = page.frameLocator("iframe").first();
      const rate = async (choice: string, criterion: string, n: number) =>
        frame.getByRole("radiogroup", { name: `${criterion} for ${choice}` }).getByRole("radio", { name: String(n) }).click();
      for (const [c, e, cl, fit] of [["a", 5, 3, 2], ["b", 3, 5, 5], ["c", 2, 4, 3]] as const) {
        await rate(c, "Effort", e);
        await rate(c, "Clarity", cl);
        await rate(c, "Fit", fit);
      }
      await frame.locator('[data-choice="b"] h3').click();
      await page.getByLabel("Message for the whole screen").fill("B: the underline reads clearly and leaves room for more tabs");
      await page.getByRole("button", { name: "Send to Claude" }).click();
      await page.waitForTimeout(400);
      await page.getByRole("button", { name: "⇩ Export" }).click();
      await page.locator('button[title*="export.html"]').waitFor({ state: "attached" });
      await page.goto(pathToFileURL(join(files.dir, "export.html")).href);
      await page.waitForTimeout(600);
    },
  },
  {
    name: "skill-redesign",
    setup: (hub) => {
      intro(hub, "/vc:redesign the account settings page", "Step 2 of the redesign is on screen: today's page with numbered regions. Tick what hurts in each one.", [
        "Read web/src/settings/AccountPage.tsx",
        "Read web/src/settings/ProfilePage.tsx",
      ]);
      void hub.screens.show("settings-pains.html", REDESIGN_PAINS);
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      for (const c of ["r2-group", "r3-scroll", "r3-danger"]) await frame.locator(`[data-choice="${c}"]`).click();
      await frame.locator('select[name="audience"]').selectOption({ index: 1 });
    },
  },
  {
    name: "skill-explain",
    setup: (hub) => {
      intro(hub, "/vc:explain src/server", "The map of src/server is on screen: one lane per folder, one box per file. Draw an arrow from a box to a lane to move it.");
      void hub.screens.show("explain-server-map.html", EXPLAIN_MAP);
    },
    after: async (page) => {
      await page.getByRole("button", { name: /^▭ Draw/ }).click();
      await page.getByRole("radio", { name: /^↗ Arrow/ }).click();
      const frame = page.frameLocator("iframe").first();
      const from = (await frame.locator("#n-price").boundingBox())!;
      const lane = (await frame.locator("#l-shared").boundingBox())!;
      await page.mouse.move(from.x + from.width * 0.8, from.y + from.height * 0.7);
      await page.mouse.down();
      await page.mouse.move(lane.x + lane.width * 0.4, lane.y + lane.height - 40, { steps: 8 });
      await page.mouse.up();
      await frame.locator(".vc-box-note textarea").fill("Move price.ts here: payments imports it too");
    },
  },
  {
    name: "skill-triage",
    setup: (hub) => {
      intro(hub, "/vc:triage 42", "Page 1 of 1 is on screen: one blocking thread and one question. Pick per card and edit the replies.");
      void hub.screens.show("triage-42-p1.html", TRIAGE_PAGE);
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="t3-fix"]').click();
      await frame.locator('[data-choice="c2-reply"]').click();
      await frame.locator(".recommend").scrollIntoViewIfNeeded();
    },
  },
  {
    name: "skill-suggest",
    setup: (hub) => {
      intro(hub, "/vc:suggest how should cart totals stay right when the cart is edited offline?", "Three approaches are on screen, with my pick at the top. Rate them if one pick doesn't say enough.", [
        "Read src/orders/price.ts",
        "Read src/orders/order.ts",
      ]);
      void hub.screens.show("suggest-cart-totals.html", SUGGEST);
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      const rate = async (choice: string, criterion: string, n: number) =>
        frame.getByRole("radiogroup", { name: `${criterion} for ${choice}` }).getByRole("radio", { name: String(n) }).click();
      for (const [c, e, r, rev] of [["a", 4, 5, 4], ["b", 2, 2, 3], ["c", 3, 3, 2]] as const) {
        await rate(c, "Effort", e);
        await rate(c, "Risk", r);
        await rate(c, "Reversibility", rev);
      }
      await frame.locator('[data-choice="a"] h3').click();
    },
  },
  {
    name: "skill-debug",
    setup: (hub) => {
      intro(hub, "/vc:debug the cart total is too low", "The evidence board is on screen: five facts from the failing test, the log and the code. Comment on any that is wrong.", [
        "Read src/orders/cart.js",
      ]);
      void hub.screens.show(
        "debug-cart-total-evidence.html",
        evidenceScreen({
          symptom: "The cart total is too low: the last item is not counted.",
          repro: "node cart.test.mjs",
          error: "AssertionError [ERR_ASSERTION]: one item\n0 !== 10",
          commits: "228563c cart: skip the trailing summary row\ne775019 cart: total()",
          source: "export function total(items) {\n  let sum = 0;\n  for (let i = 0; i < items.length - 1; i++) sum += items[i].price * items[i].qty;\n  return sum;",
        }),
      );
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('textarea[name="facts"]').fill("It started after the summary-row change");
    },
  },
  {
    name: "skill-debug-hypotheses",
    setup: (hub) => {
      intro(hub, "/vc:debug the cart total is too low", "Three hypotheses are on screen, with my estimate of how likely each is and what it costs to test. I would probe h1 first.");
      void hub.screens.show("debug-cart-total-hypotheses.html", HYPOTHESES);
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="h1-probe"]').click();
      await frame.locator('[data-choice="h2-ruleout"]').click();
      await frame.locator('textarea[name="h2-note"]').fill("e3 is 0, not a string");
      await frame.locator(".recommend").scrollIntoViewIfNeeded();
    },
  },
  {
    name: "skill-onboard",
    setup: (hub) => {
      intro(hub, "/vc:onboard frontend, show the cart total with tax", "Your route is on screen: four stops in reading order, in the folders they live in. Drag the list to change the order.", [
        "Read README.md",
        "Read package.json",
      ]);
      void hub.screens.show("onboard-frontend-cart-tax-route.html", routeScreen(LANES, STOPS, ROUTE_WHY));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-rank="route"] > [data-item="s3"]').focus();
      await frame.locator('[data-rank="route"] > [data-item="s3"]').press("Alt+ArrowUp");
      await frame.locator('textarea[name="add"]').fill("How the tests run");
    },
  },
  {
    name: "skill-onboard-stops",
    setup: (hub) => {
      intro(hub, "/vc:onboard frontend, show the cart total with tax", "Page 1 of the stops is on screen. Mark each one Got it or Confused, and say what is unclear.");
      const read = (path: string) => readFileSync(join(root, "tests", "fixtures", "onboard-repo", path), "utf8");
      void hub.screens.show("onboard-frontend-cart-tax-p1.html", stopsPage(1, 1, "<code>s3</code>", tourCards(read, "0001 cart-rows: One row per item, total below")));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="s1-got"]').click();
      await frame.locator('[data-choice="s3-got"]').click();
      await frame.locator('[data-choice="s2-confused"]').click();
      await frame.locator('textarea[name="s2-note"]').fill("Where does the total come from?");
      await frame.locator("#s2 .wf-note").scrollIntoViewIfNeeded();
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-testgap",
    setup: (hub) => {
      intro(hub, "/vc:testgap src", "The heat map is on screen: each file coloured by lines changed in six months times the lines without coverage. Comment on a box to skip it or to say it matters.", [
        "Read coverage/coverage-summary.json",
        "Read coverage/coverage-final.json",
      ]);
      void hub.screens.show("testgap-src-map.html", testgap.mapScreen(testgap.AREA, testgap.LANES, testgap.FILES, "2026-06-05", testgap.MAP_WHY, testgap.MAP_NOTE));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await page.getByRole("button", { name: /Comment/ }).click();
      await frame.locator("#n-tax").click();
      await frame.locator(".vc-comment textarea").fill("This matters: wrong VAT is a legal problem");
      await page.getByRole("button", { name: /Comment/ }).click();
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-testgap-gaps",
    setup: (hub) => {
      intro(hub, "/vc:testgap src", "Three gaps are on screen, tax.js first as you asked. Each has its untested code, a test sketch and the file it goes in.");
      void hub.screens.show("testgap-src-p1.html", testgap.gapsPage(1, 1, testgap.GAPS_WHY, testgap.GAPS));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="g1-write"]').click();
      await frame.locator('[data-choice="g2-write"]').click();
      await frame.locator('textarea[name="g2-note"]').fill("Discounts first; render can wait");
      await frame.locator('[data-choice="g3-later"]').click();
      await frame.locator("#g2").evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-postmortem",
    setup: (hub) => {
      intro(hub, "/vc:postmortem checkout-prices", "The timeline is on screen: the commits, deploy tags, your log and the alert, by time in UTC. Correct anything in place with Edit.", [
        "Bash git log --since=2026-11-20T13:09Z --until=2026-11-20T14:36Z",
      ]);
      void hub.screens.show(`postmortem-${INCIDENT}-timeline.html`, timelineScreen(TITLE, timelineEvents({ badSha: "d5c87f5", revertSha: "bab63fe", tag1: "deploy-2026-11-20.1", tag2: "deploy-2026-11-20.2" })));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await page.getByRole("button", { name: "✏ Edit", exact: true }).click();
      await frame.locator("#t4-time").click();
      await page.keyboard.press("End");
      await page.keyboard.press("Backspace");
      await page.keyboard.type("2");
      await page.keyboard.press("Enter");
      await frame.locator("body").press("Escape");
      await frame.locator('textarea[name="missing"]').fill("14:20 Support reported customers charged the old price");
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-postmortem-causes",
    setup: (hub) => {
      intro(hub, "/vc:postmortem checkout-prices", "The causes are on screen: the events above, three factors below with my weights. f1 looks like the root. Draw an arrow from a cause to what it caused.");
      const events = timelineEvents({ badSha: "d5c87f5", revertSha: "bab63fe", tag1: "deploy-2026-11-20.1", tag2: "deploy-2026-11-20.2" })
        .filter((e) => [1, 3, 4, 6, 7].includes(e.k))
        .map((e) => (e.k === 4 ? { ...e, time: "14:12" } : e));
      void hub.screens.show(`postmortem-${INCIDENT}-causes.html`, causesScreen(TITLE, events, FACTORS, CAUSES_REC));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="f1-root"]').click();
      await frame.locator("#l-events").scrollIntoViewIfNeeded();
      await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
      await page.getByRole("radio", { name: "↗ Arrow", exact: true }).click();
      const from = (await frame.locator("#t1").boundingBox())!;
      const to = (await frame.locator("#f1 > h3.wf-title").boundingBox())!;
      await page.mouse.move(from.x + from.width / 2, from.y + from.height - 8);
      await page.mouse.down();
      await page.mouse.move(to.x + 160, to.y + to.height / 2, { steps: 8 });
      await page.mouse.up();
      await frame.locator(".vc-box-note textarea").fill("this commit brought the cache");
      await page.getByRole("button", { name: /Drawing/ }).click();
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-upgrade",
    setup: (hub) => {
      intro(hub, "/vc:upgrade", "Four packages are outdated: one patch, two minor, one major. Their cards are on screen; express 5 breaks two lines here.", ["Bash npm outdated --json", "Bash gh api repos/expressjs/express/releases"]);
      void hub.screens.show("upgrade-plan-p1.html", packagesPage(1, 1, upgradePkgs().map((p) => [p, CARD_INFO[p.name]!])));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="u1-batch"]').click();
      await frame.locator('[data-choice="u2-upgrade"]').click();
      await frame.locator("#u2").scrollIntoViewIfNeeded();
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-upgrade-plan",
    setup: (hub) => {
      intro(hub, "/vc:upgrade", "The plan is on screen: two batches with their exact commands. Send runs them as shown.");
      const pkgs = upgradePkgs();
      void hub.screens.show("upgrade-plan-run.html", planScreen(batches(pkgs, ["u1-batch", "u2-upgrade", "u3-pin", "u4-batch"]), ["npm test"]));
    },
  },
  {
    name: "skill-schema",
    setup: (hub) => {
      intro(hub, "/vc:schema", "The data model is on screen: one lane per schema, one box per table with its columns and keys, relations as lines. Comment on a column, or draw an arrow to move it.", [
        "Bash git ls-files | rg '\\.prisma$|migrations/.+\\.sql$'",
        "Read prisma/schema.prisma",
        "Read migrations/001_reporting.sql",
      ]);
      void hub.screens.show("schema-all-map.html", schemaMap("The data model of tiny-shop-db", SCHEMA_LANES, TABLES, SCHEMA_WHY));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await page.getByRole("button", { name: /Comment/ }).click();
      await frame.locator("#n-daily-sales--revenue-cents").click();
      await frame.locator(".vc-comment textarea").fill("Can this overflow?");
      await page.getByRole("button", { name: /Comment/ }).click();
      await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
      await page.getByRole("radio", { name: "↗ Arrow", exact: true }).click();
      const from = (await frame.locator("#n-order--shipping-street").boundingBox())!;
      const session = (await frame.locator("#n-session").boundingBox())!;
      await page.mouse.move(from.x + 40, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(session.x + session.width / 2, session.y + session.height + 70, { steps: 8 });
      await page.mouse.up();
      await frame.locator(".vc-box-note textarea").fill("The address belongs with the user");
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-circuit",
    setup: (hub) => {
      intro(hub, "/vc:circuit", "The board is on screen: one lane per sheet, one box per part with its pins and nets, signal nets as lines. Comment on a pin, or draw an arrow to propose a connection.", [
        "Bash git ls-files | rg '\\.kicad_(pro|sch|pcb)$|\\.net$'",
        "Bash node netlist.mjs board.net",
      ]);
      void hub.screens.show("circuit-board-map.html", circuitMap("The sensor board", fixtureModel(), CIRCUIT_MAP_WHY));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await page.getByRole("button", { name: /Comment/ }).click();
      await frame.locator("#n-u1--3").click();
      await frame.locator(".vc-comment textarea").fill("Is EN meant to float?");
      await page.getByRole("button", { name: /Comment/ }).click();
      // The comment scrolls U1 into view: go back up so the recommendation and the net chips show.
      await frame.locator(".recommend").evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-circuit-brief",
    setup: (hub) => {
      intro(hub, "/vc:circuit new", "The brief is on screen, filled with what you said so far. Correct it and send: nothing is written until you send the map.", ["Bash kicad-cli version", "Bash ls /usr/share/kicad/symbols"]);
      void hub.screens.show("circuit-sensor-node-brief.html", briefScreen());
    },
    after: async (page) => {
      await page.frameLocator("iframe").first().locator('input[name="power"]').fill("5 V from a 2-pin header, up to 150 mA");
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-circuit-blocks",
    setup: (hub) => {
      intro(hub, "/vc:circuit new", "The blocks are on screen with the signals between them. Comment on a block to change it, or draw an arrow to propose a signal.");
      void hub.screens.show("circuit-sensor-node-blocks.html", blocksScreen(BLOCKS_WHY));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
      await page.getByRole("radio", { name: "↗ Arrow", exact: true }).click();
      const from = (await frame.locator("#b-sensor").boundingBox())!;
      const to = (await frame.locator("#b-power").boundingBox())!;
      await page.mouse.move(from.x + from.width / 2, from.y + from.height - 8);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + to.height - 8, { steps: 8 });
      await page.mouse.up();
      await frame.locator(".vc-box-note textarea").fill("Sensor enable from Power?");
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-circuit-parts",
    setup: (hub) => {
      intro(hub, "/vc:circuit new", "One card per block, each with two options: the part, the passives around it with their values and where they come from, the footprint and the symbol.");
      void hub.screens.show("circuit-sensor-node-parts.html", partsScreen(PARTS_WHY));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="p1-a"]').click();
      await frame.locator('[data-choice="p2-a"]').click();
      await frame.locator("#p1 .wf-title").scrollIntoViewIfNeeded();
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-circuit-map",
    setup: (hub) => {
      const run = spawnSync(process.execPath, [SCHEMATIC, "validate", join(FIXTURE_NEW, "design.json")], { encoding: "utf8", env: { ...process.env, ...FIXTURE_ENV } });
      if (run.status !== 0) throw new Error(`schematic.mjs validate: ${run.stderr}`);
      const valid = JSON.parse(run.stdout) as { sha256: string; files: string[]; labelled: string[] };
      intro(hub, "/vc:circuit new", "The agreed design is on screen, with the folder, the files and the design's sha256 that sending it writes. A comment or an arrow gives a new version instead.", ["Bash node schematic.mjs validate design.json"]);
      void hub.screens.show("circuit-sensor-node-map.html", newMapScreen(designModel(), { folder: "~/projects/firmware/sensor-node", files: valid.files, sha256: valid.sha256, labelled: valid.labelled }));
    },
    after: async (page) => {
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-circuit-findings",
    setup: (hub) => {
      intro(hub, "/vc:circuit", "Three findings are on screen, each with the pins and nets it rests on, its evidence and the risk of ordering as is. Nothing in KiCad changes: the agreed changes go in the record.");
      void hub.screens.show("circuit-board-findings.html", findingsScreen(FINDINGS_WHY, FINDINGS));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="f1-do"]').click();
      await frame.locator('[data-choice="f2-do"]').click();
      await frame.locator('[data-choice="f3-do"]').click();
      await frame.locator("#f1 .wf-title").scrollIntoViewIfNeeded();
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-schema-changes",
    setup: (hub) => {
      intro(hub, "/vc:schema", "Three changes are on screen, each with its draft migration, the code that reads the columns and the risk. Nothing runs: the SQL goes in the record.");
      void hub.screens.show("schema-all-changes.html", changesScreen(CHANGES_WHY, CHANGES));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="c1-do"]').click();
      await frame.locator('[data-choice="c2-do"]').click();
      await frame.locator('[data-choice="c3-drop"]').click();
      await frame.locator('textarea[name="c3-note"]').fill("Revenue per day stays far below that");
      await frame.locator("#c1 .wf-title").scrollIntoViewIfNeeded();
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-perf",
    setup: (hub) => {
      intro(hub, "/vc:perf npm run report", "The profile is on screen as a flame graph: each box a function, as wide as its share of the time. Comment on a box to ask about it.", [
        "Bash mkdir -p /tmp/vc-perf-report/base && for i in $(seq 1 3); do node --cpu-prof --cpu-prof-dir=/tmp/vc-perf-report/base report.js; done",
        "Bash node src/plugin/skills/perf/flame.mjs /tmp/vc-perf-report/base/*.cpuprofile --own . --title 'npm run report'",
      ]);
      // The skill's own helper on the fixture's checked-in profile.
      const flame = join(root, "src", "plugin", "skills", "perf", "flame.mjs");
      const profile = join(root, "tests", "fixtures", "perf-app", "report.cpuprofile");
      void hub.screens.show("perf-report-flame.html", execFileSync(process.execPath, [flame, profile, "--own", "/work/sales-report", "--title", "npm run report"], { encoding: "utf8" }));
    },
    after: async (page) => {
      await page.getByRole("button", { name: /Comment/ }).click();
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[title^="(garbage collector)"] > .wf-fl').click();
      await frame.locator(".vc-comment textarea").fill("Expected: it is the rows we build");
      await page.getByRole("button", { name: /Comment/ }).click();
    },
  },
  {
    name: "skill-perf-ideas",
    setup: (hub) => {
      intro(hub, "/vc:perf npm run report", "Two ideas are on screen, each with its diff and my guess at its gain and cost. Send applies the diffs you mark Try and profiles again.");
      void hub.screens.show("perf-report-ideas.html", ideasScreen(IDEAS_WHY, IDEAS, CHECK));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="i1-try"]').click();
      await frame.locator('[data-choice="i2-drop"]').click();
      await frame.locator('textarea[name="i2-note"]').fill("The keys may get letters later");
      await frame.locator("#i1 pre").scrollIntoViewIfNeeded();
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-api",
    setup: (hub) => {
      intro(hub, "/vc:api orders: page GET /orders, at most 50 per page", "Three designs are on screen, one block per endpoint. Take an endpoint from another design with its Use this button.", [
        "Read openapi.json",
        "Bash rg -l /orders --glob '!src/**' .",
      ]);
      void hub.screens.show("api-orders-options.html", optionsScreen(RESOURCE, LABELS, DESIGNS, DESIGN_WHY));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="a"] h3').first().click();
      await frame.locator("#post-orders-b").hover();
      await frame.locator("#post-orders-b .vc-part-use").click();
      await frame.locator('[data-choice="a"]').scrollIntoViewIfNeeded();
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "skill-api-check",
    setup: (hub) => {
      intro(hub, "/vc:api orders: page GET /orders, at most 50 per page", "The check board is on screen: each request of the plan against the build on 127.0.0.1, one row per contract row. GET /orders?limit=51 should be a 400.", [
        "Bash PORT=0 npm start",
        "Bash curl -sS -X GET -w '\\n%{http_code}' http://127.0.0.1:41873/orders?limit=2",
      ]);
      const checks = atPort(CHECKS, "41873").map((c, i) => ({ ...c, got: FIRST_RUN[i] }));
      void hub.screens.show("api-orders-check.html", checkBoard(RESOURCE, checks), undefined, { wait: false });
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="c1-fix"]').click();
      await frame.locator('textarea[name="c1-note"]').fill("51 must be a 400");
      await frame.locator("#c1").scrollIntoViewIfNeeded();
      await page.mouse.move(100, 500);
    },
  },
  {
    name: "rank",
    setup: (hub) => {
      intro(hub, "Help me order the dashboard widgets", "On screen: the four widgets as a ranked list next to a live mockup.");
      void hub.screens.show("widgets.html", RANK);
    },
  },
  {
    name: "screen-strip",
    setup: screenNav,
    after: async (page) => {
      await page.getByRole("button", { name: /show the strip/ }).click();
    },
  },
  {
    name: "screen-fan",
    setup: screenNav,
    after: async (page) => {
      await page.getByRole("button", { name: /show the strip/ }).click();
      await page.getByRole("button", { name: /^01 header-styles/ }).click();
    },
  },
  {
    name: "screen-sheet",
    setup: screenNav,
    after: async (page) => {
      await page.getByRole("button", { name: /show the strip/ }).click();
      await page.getByRole("button", { name: /Sheet/ }).click();
    },
  },
  {
    name: "screen-finder",
    setup: screenNav,
    after: async (page) => {
      await page.getByRole("button", { name: /Go to/ }).click();
      await page.getByRole("combobox", { name: "Name or number" }).fill("nav");
    },
  },
  {
    // Below 768px with a touch pointer: Chat and Screen tabs, comfortable density, no key hints.
    name: "phone-strip",
    viewport: { width: 375, height: 812 },
    query: "?pointer=coarse",
    setup: screenNav,
    after: async (page) => {
      await page.getByRole("tab", { name: /Screen/ }).click();
      await page.getByRole("button", { name: /show the strip/ }).click();
    },
  },
  {
    name: "phone-finder",
    viewport: { width: 375, height: 812 },
    query: "?pointer=coarse",
    setup: screenNav,
    after: async (page) => {
      await page.getByRole("tab", { name: /Screen/ }).click();
      await page.getByRole("button", { name: /Go to/ }).click();
      await page.getByRole("combobox", { name: "Name or number" }).fill("nav");
    },
  },
  {
    name: "subagent-bar",
    clip: { x: 0, y: 40, width: 380, height: 860 },
    setup: subagents,
  },
  {
    name: "subagents",
    setup: subagents,
    after: async (page) => {
      await page.getByRole("button", { name: /1 agent running/ }).click();
    },
  },
  {
    name: "question",
    setup: (hub) => {
      intro(hub, "Where should the navigation go?", "Two layouts to pick from; each option has a preview.");
      void hub.cards.canUseTool("AskUserQuestion", QUESTION, { signal: signal(), toolUseID: "q1" } as never);
    },
  },
  {
    name: "decisions",
    hub: () => {
      const repo = recordsRepo();
      return { repoRoot: async () => repo, history: { list: async () => [], preview: async () => ({ cwd: "", messages: [] }) } };
    },
    setup: async (hub) => {
      intro(hub, "Redesign the account header", "The new header is approved. Save to repo writes its decision record; it supersedes 0003.");
      await new Promise((r) => setTimeout(r, 100));
      hub.contracts.save({ screen: "account-header-v4.html", version: 1, state: "approved", reminded: false, file: "contract-account-header-v4-1.html", rows: [], updatedAt: Date.now() });
    },
    after: async (page, files) => {
      // A skill's session note: listed under the repository's records.
      saveSkillRecord(files, { skill: "triage", slug: "42", markdown: "# Triage of PR 42\n\n## Decided\n\n- **t3** Fix: held until the fix is at the PR head\n- **c2** Reply: posted\n" });
      await page.getByRole("button", { name: /History/ }).click();
      await page.getByRole("tab", { name: "Decisions" }).click();
      await page.frameLocator("iframe.record-mockup").locator("#save").waitFor();
    },
  },
  {
    name: "approval",
    clip: { x: 0, y: 40, width: 380, height: 270 },
    setup: (hub) => {
      intro(hub, "Add a test for the header and run it", "Test added. Running it now.", ["Write tests/web/header.test.tsx"]);
      hub.setBusy(true);
      void hub.cards.canUseTool(
        "Bash",
        { command: "npm test -- tests/web/header.test.tsx", description: "Run the new header test" },
        {
          signal: signal(),
          toolUseID: "b1",
          suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test:*" }], behavior: "allow", destination: "localSettings" }],
        } as never,
      );
    },
  },
];

async function main(): Promise<void> {
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? process.env.VC_CHROME ?? "/usr/bin/google-chrome-stable" });
  const scratch = mkdtempSync(join(tmpdir(), "vc-shots-"));
  try {
    // ONLY=mix,draw shoots just those stages.
    for (const stage of STAGES.filter((s) => !process.env.ONLY || process.env.ONLY.split(",").includes(s.name))) {
      const files = new SessionFiles(scratch, stage.name);
      let server: AppServer | null = null;
      const hub = new Hub({ files, context: { cwd: "~/projects/shop-web", forkOf: null, sessionId: null }, screenUrl: (id) => server!.screenUrl(id), frameCss: () => server!.frameCss(), ...stage.hub?.() });
      server = new AppServer({ hub, screenCap: newSecret(), webDist: join(root, "dist", "web"), runtimeDist: join(root, "dist", "runtime") });
      await server.listen(0);
      // A started session: until auth is "subscription" the connecting overlay covers the page.
      hub.setAuth("subscription");
      await stage.setup(hub, server);
      const page = await browser.newPage({ viewport: stage.viewport ?? { width: 1440, height: 900 }, deviceScaleFactor: 1 });
      await page.goto(server.url + (stage.query ?? ""));
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(800);
      if (stage.after) {
        await stage.after(page, files);
        await page.waitForTimeout(400);
      }
      const path = join(out, `${stage.name}.png`);
      await page.screenshot({ path, clip: stage.clip });
      process.stdout.write(`wrote ${path}\n`);
      await page.close();
      hub.stop();
      await server.close();
      appServer?.closeAllConnections();
      appServer?.close();
      appServer = null;
    }
  } finally {
    await browser.close();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    process.stderr.write(String(e?.stack ?? e) + "\n");
    process.exit(1);
  },
);
