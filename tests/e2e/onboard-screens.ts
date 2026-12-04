/**
 * /vc:onboard's screens on the fixture repo (`tests/fixtures/onboard-repo`), in the markup its SKILL.md
 * asks for: the role and goal, the route (lanes `l-…`, stops `s<k>`, a rank list for the reading order),
 * stop cards `s<k>` with Got it / Confused (`_shared/cards.md`), a second try for a confused stop, and
 * the first task with the ONBOARDING.md toggle. The e2e and the docs screenshots both use them.
 */

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export const ONBOARD_STYLE = `<style>
  .wf-lanes{display:grid;grid-template-columns:repeat(3,1fr);gap:0;border:1px solid var(--border);border-radius:8px;overflow:hidden}
  .wf-lane{background:var(--bg-secondary);color:var(--text-primary);padding:10px;border-right:1px solid var(--border);min-height:120px}
  .wf-lane:last-child{border-right:0}
  .wf-lane h3{margin:0 0 8px;font-size:13px;color:var(--text-secondary);font-family:ui-monospace,monospace}
  .wf-stop{background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:6px;padding:6px 8px;margin:0 0 8px;font-size:13px}
  .wf-stop b{display:inline-block;min-width:24px}
  .wf-stop code{font-size:12px}
  .wf-route{margin:14px 0}
  .wf-card{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:0 0 14px}
  .wf-card h3.wf-title{margin:0 0 6px;font-size:15px}
  .wf-card p{font-size:13px;margin:4px 0}
  .wf-card pre{font-family:ui-monospace,monospace;font-size:12px;white-space:pre;overflow-x:auto;margin:6px 0;background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:6px;padding:6px 10px}
  .wf-card .options{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
  .wf-note{display:block;margin-top:8px;font-size:13px}
  .wf-note textarea,.wf-field textarea{width:100%;box-sizing:border-box}
  .wf-flow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0}
  .wf-flow span{background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:6px;padding:4px 8px;font-size:12px;font-family:ui-monospace,monospace}
</style>`;

const option = (value: string, letter: string, title: string, body: string, rec: "" | "low" | "medium" | "high" = "") =>
  `<div class="option" data-choice="${value}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ` <span class="recommended" data-confidence="${rec}">Recommended</span>` : ""}</h3><p>${body}</p></div></div>`;

/** Step 1, `onboard-<slug>-who.html`: the role as one `.options`, the goal as a field. */
export function whoScreen(goal: string): string {
  return `${ONBOARD_STYLE}
<h2>Onboarding: who are you here as?</h2>
<div class="recommend"><b>My recommendation: Frontend.</b> You named the cart page; most of what it touches is in <code>src/web</code> and the price code it shares with the server.</div>
<div class="options">
${option("role-frontend", "F", "Frontend", "The web client: views and what they fetch.", "medium")}
${option("role-backend", "B", "Backend", "The server and its routes.")}
${option("role-fullstack", "S", "Full stack", "Both, in the order a request goes.")}
${option("role-reviewer", "R", "Reviewer", "Where changes land and how they are tested.")}
${option("role-other", "O", "Other", "Say what in the goal field.")}
</div>
<label class="wf-field section"><div class="label">Your first task</div><textarea name="goal" rows="2">${esc(goal)}</textarea></label>`;
}

export type Stop = { k: number; lane: string; files: string[]; what: string };

/** Step 3, `onboard-<slug>-route.html`: lanes per top folder, stops numbered, the order as a rank list. */
export function routeScreen(lanes: string[], stops: Stop[], why: string): string {
  const lane = (l: string) => `<section class="wf-lane" id="l-${l}"><h3>src/${l}/</h3>
${stops
  .filter((s) => s.lane === l)
  .map((s) => `<div class="wf-stop" id="s${s.k}"><b>s${s.k}</b> ${s.files.map((f) => `<code>${f}</code>`).join(", ")}<br>${s.what}</div>`)
  .join("\n")}
</section>`;
  return `${ONBOARD_STYLE}
<h2>Your route through tiny-shop</h2>
<p class="subtitle">Drag the list to change the order; comment on a stop to drop it or ask about it; add stops below.</p>
<div class="recommend"><b>My recommendation: this order.</b> ${why}</div>
<div class="wf-lanes">
${lanes.map(lane).join("\n")}
</div>
<div class="wf-route section"><div class="label">Reading order</div>
<ol data-rank="route">
${stops.map((s) => `<li data-item="s${s.k}">s${s.k} · ${s.files.join(", ")}</li>`).join("\n")}
</ol></div>
<label class="wf-field section"><div class="label">Stops to add</div><textarea name="add" rows="2" placeholder="For example: how the tests run"></textarea></label>`;
}

export type StopCard = { k: number; title: string; files: string; what: string; code: string; run: string; records?: string };

const verdicts = (k: number) => `<div class="options">
    ${option(`s${k}-got`, "✓", "Got it", "I can find my way here.")}
    ${option(`s${k}-confused`, "?", "Confused", "Say what in the note.")}
  </div>`;

/** One stop card: the files, what it does, the lines that matter, how to run it, its decision records. */
export const stopCard = (c: StopCard) => `
<section class="wf-card" id="s${c.k}">
  <h3 class="wf-title">s${c.k}. ${c.title}</h3>
  <p><b>Files:</b> ${c.files}</p>
  <p>${c.what}</p>
  <pre>${esc(c.code)}</pre>
  <p><b>Run:</b> <code>${esc(c.run)}</code></p>
  ${c.records ? `<p><b>Decision records:</b> ${c.records}</p>` : ""}
  ${verdicts(c.k)}
  <label class="wf-note">What is unclear<textarea name="s${c.k}-note" rows="1"></textarea></label>
</section>`;

/** Step 4, `onboard-<slug>-p<n>.html`: up to six stop cards, no verdict recommended. */
export const stopsPage = (n: number, of: number, closest: string, cards: StopCard[]) => `${ONBOARD_STYLE}
<h2>Stops, page ${n} of ${of}</h2>
<p class="subtitle">Read each stop, then mark it Got it or Confused. Say in the note what is unclear; unmarked stops come back later.</p>
<div class="recommend"><b>Read ${closest} most closely.</b> Every total in the app goes through it.</div>
${cards.map(stopCard).join("\n")}`;

/** Step 5, `onboard-<slug>-s<k>-v2.html`: the confused stop again, another way, same id and verdicts. */
export const againScreen = (k: number, title: string, note: string, flow: string[], body: string) => `${ONBOARD_STYLE}
<h2>s${k} again: ${title}</h2>
<p class="subtitle">You said: “${esc(note)}”</p>
<section class="wf-card" id="s${k}">
  <div class="wf-flow">${flow.map((f) => `<span>${esc(f)}</span>`).join(" → ")}</div>
  <p>${body}</p>
  ${verdicts(k)}
  <label class="wf-note">What is still unclear<textarea name="s${k}-note" rows="1"></textarea></label>
</section>`;

/** Step 6, `onboard-<slug>-task.html`: the goal tied to the stops, and the ONBOARDING.md toggle, off. */
export const taskScreen = (goal: string, open: string[], test: string, ask: string) => `${ONBOARD_STYLE}
<h2>Your first task: ${esc(goal)}</h2>
<section class="wf-card" id="task">
  <p><b>Open first:</b></p>
  <ul>${open.map((o) => `<li>${o}</li>`).join("")}</ul>
  <p><b>Run:</b> <code>${esc(test)}</code></p>
  <p><b>Ask:</b> ${ask}</p>
</section>
<label class="section"><input type="checkbox" role="switch" name="write-onboarding"> Also write ONBOARDING.md to the repo (uncommitted)</label>`;

// The fixture tour: three lanes, four stops, a frontend person who will change the cart page.
export const GOAL = "Show the cart total with tax on the cart page";
export const LANES = ["server", "web", "shared"];
export const STOPS: Stop[] = [
  { k: 1, lane: "web", files: ["app.js"], what: "Entry of the web client: fetches /cart." },
  { k: 2, lane: "web", files: ["cart-view.js"], what: "Draws the cart; decision 0001." },
  { k: 3, lane: "shared", files: ["price.js"], what: "Every total and price format." },
  { k: 4, lane: "server", files: ["routes.js"], what: "GET /cart and its total." },
];
export const ROUTE_WHY =
  "You will change the cart page, so start where the browser starts (<code>s1</code>), then the view you will edit (<code>s2</code>) and the price code under it (<code>s3</code>, imported by 3 files). The server route (<code>s4</code>) last: it only sums.";

/** The stop cards of page 1 in route order (s4 dropped, s5 added), code read through `read(path)`. */
export function tourCards(read: (path: string) => string, records: string): StopCard[] {
  const lines = (path: string, from: number, to: number) => read(path).split("\n").slice(from, to).join("\n").trim();
  return [
    { k: 1, title: "Where the browser starts", files: "<code>src/web/app.js</code>", what: "Fetches <code>/cart</code> and hands it to the view.", code: lines("src/web/app.js", 0, 6), run: "npm start" },
    { k: 3, title: "The price code", files: "<code>src/shared/price.js</code>", what: "Whole cents everywhere; <code>lineTotal</code> is the one place a line is priced.", code: lines("src/shared/price.js", 0, 8), run: "npm test" },
    { k: 2, title: "The cart view", files: "<code>src/web/cart-view.js</code>", what: "One row per item, then the total.", code: lines("src/web/cart-view.js", 3, 7), run: "npm test", records },
    { k: 5, title: "How the tests run", files: "<code>tests/price.test.mjs</code>", what: "Plain <code>node:assert</code>, no runner.", code: lines("tests/price.test.mjs", 0, 6), run: "npm test" },
  ];
}
