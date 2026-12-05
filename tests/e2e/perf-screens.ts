/**
 * /vc:perf's screens on the fixture app (`tests/fixtures/perf-app`), in the markup its SKILL.md asks
 * for: the plan screen with the exact profile command and a runs slider, idea cards `i<k>` with gain and
 * cost sliders (`_shared/cards.md`), and the `wait: false` try board. The flame screen itself is the
 * helper's output (`src/plugin/skills/perf/flame.mjs`). The e2e and the docs screenshots use them.
 */

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export const PERF_STYLE = `<style>
  .wf-card{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:0 0 14px}
  .wf-card h3.wf-title{margin:0 0 6px;font-size:15px}
  .wf-card p{font-size:13px;margin:4px 0}
  .wf-card pre,.wf-cmd{font-family:ui-monospace,monospace;font-size:12px;white-space:pre;overflow-x:auto;margin:6px 0;background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:6px;padding:6px 10px}
  .wf-card .options{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .wf-card .options.wf-two{grid-template-columns:repeat(2,1fr)}
  .wf-sliders{display:flex;gap:24px;font-size:13px;margin:6px 0 8px}
  .wf-sliders label{display:flex;align-items:center;gap:6px}
  .wf-note{display:block;margin-top:8px;font-size:13px}
  .wf-note textarea{width:100%;box-sizing:border-box}
  .wf-runs{width:100%;border-collapse:collapse;font-size:13px;margin:6px 0 14px}
  .wf-runs th,.wf-runs td{border-bottom:1px solid var(--border);padding:6px 8px;text-align:left}
  .wf-runs td.num{font-variant-numeric:tabular-nums}
</style>`;

const option = (value: string, letter: string, title: string, body: string, rec: string | false) =>
  `<div class="option" data-choice="${value}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ` <span class="recommended" data-confidence="${rec}">Recommended</span>` : ""}</h3><p>${body}</p></div></div>`;

/** Step 1, `perf-<slug>-run.html`: the exact command, how often it runs, Run or Change. */
export function planScreen(what: string, command: string, dir: string, runs: number, why: string): string {
  const loop = `mkdir -p ${dir}\nfor i in $(seq 1 ${runs}); do\n  ${command}\ndone`;
  return `${PERF_STYLE}
<h2>Profile ${esc(what)}</h2>
<p class="subtitle">Send runs exactly this command, as many times as the slider says, and nothing else.</p>
<div class="recommend"><b>My recommendation: run it as shown.</b> ${why}</div>
<pre class="wf-cmd" id="run-cmd">${esc(loop)}</pre>
<p>The profiles go to <code>${esc(dir)}</code>, outside the repo.</p>
<div class="section"><div class="label">Runs</div><input type="range" name="runs" min="1" max="10" value="${runs}"></div>
<div class="wf-card" id="run">
  <div class="options wf-two">
    ${option("run-go", "R", "Run", "Run this command, as many times as the slider says.", "high")}
    ${option("run-change", "C", "Change", "Say what to change below; I show the plan again.", false)}
  </div>
  <label class="wf-note">What to change<textarea name="run-note" rows="1"></textarea></label>
</div>`;
}

export type Idea = { k: number; frames: string; title: string; diff: string; saves: string; gain: number; cost: number; rec: "try" | "later" | "drop" };

const ideaCard = (i: Idea, confidence: string) => `
<section class="wf-card" id="i${i.k}">
  <h3 class="wf-title">i${i.k}. ${i.title}</h3>
  <p>${i.frames}</p>
  <pre>${esc(i.diff)}</pre>
  <p>${i.saves}</p>
  <div class="wf-sliders">
    <label>Gain <input type="range" name="i${i.k}-gain" min="1" max="5" value="${i.gain}"></label>
    <label>Cost <input type="range" name="i${i.k}-cost" min="1" max="5" value="${i.cost}"></label>
  </div>
  <div class="options">
    ${option(`i${i.k}-try`, "T", "Try", "Apply this diff, then profile again.", i.rec === "try" && confidence)}
    ${option(`i${i.k}-later`, "L", "Later", "Keep it in the record.", i.rec === "later" && "medium")}
    ${option(`i${i.k}-drop`, "D", "Drop", "Not worth it; say why.", i.rec === "drop" && "medium")}
  </div>
  <label class="wf-note">Note<textarea name="i${i.k}-note" rows="1"></textarea></label>
</section>`;

/** Step 4, `perf-<slug>-ideas.html`: idea cards with gain and cost sliders, and the check after each try. */
export const ideasScreen = (why: string, ideas: Idea[], check: string) => `${PERF_STYLE}
<h2>Ideas</h2>
<p class="subtitle">Send applies the diffs on the cards marked Try, one at a time, and after each runs the same profile command and the check shown. Nothing is committed.</p>
<div class="recommend"><b>My recommendation: try i1.</b> ${why}</div>
${ideas.map((i) => ideaCard(i, i.k === 1 ? "high" : "medium")).join("\n")}
<p>The check after each try:</p>
<pre class="wf-cmd">${esc(check)}</pre>`;

export type TryRow = { k: number; title: string; before: number | null; after: number | null; check: string };

/** Step 5, `perf-<slug>-try.html` (`wait: false`): one row per try, updated as each runs; Keep or Revert at the end. */
export function tryBoard(rows: TryRow[], done: boolean): string {
  const ms = (n: number | null) => (n === null ? "…" : `${n} ms`);
  const gain = (r: TryRow) => (r.before !== null && r.after !== null ? `${r.before - r.after} ms (${Math.round(((r.before - r.after) / r.before) * 100)} %)` : "…");
  const table = `<table class="wf-runs"><thead><tr><th>Idea</th><th>Before</th><th>After</th><th>Gain</th><th>Check</th></tr></thead><tbody>
${rows.map((r) => `<tr id="row-i${r.k}"><td>i${r.k}. ${r.title}</td><td class="num">${ms(r.before)}</td><td class="num">${ms(r.after)}</td><td class="num">${gain(r)}</td><td>${r.check}</td></tr>`).join("\n")}
</tbody></table>`;
  if (!done) return `${PERF_STYLE}\n<h2>Trying the ideas</h2>\n<p class="subtitle">Each try runs the approved profile command again. This board updates as they run.</p>\n${table}`;
  const card = (r: TryRow) => `
<section class="wf-card" id="i${r.k}">
  <h3 class="wf-title">i${r.k}. ${r.title}: ${gain(r)}</h3>
  <div class="options wf-two">
    ${option(`i${r.k}-keep`, "K", "Keep", "Leave the change in the tree, uncommitted.", "high")}
    ${option(`i${r.k}-revert`, "R", "Revert", "Take the change out again.", false)}
  </div>
</section>`;
  return `${PERF_STYLE}
<h2>Tries done</h2>
<p class="subtitle">Keep or revert each change. Nothing is committed.</p>
<div class="recommend"><b>My recommendation: keep i1.</b> It saves the most and the check is green.</div>
${table}
${rows.map(card).join("\n")}`;
}

// The fixture's plan and ideas, as the e2e and the docs screenshots show them.
export const PERF_DIR = "/tmp/vc-perf-report/base";
export const PERF_COMMAND = `node --cpu-prof --cpu-prof-dir=${PERF_DIR} report.js`;
export const PLAN_WHY = "<code>npm run report</code> is <code>node report.js</code>, so Node's own profiler covers it; three runs give a median that one slow start does not move.";
export const IDEAS_WHY = "<code>slowKey</code> and the comparator around it take most of the run; building each key once removes both.";
export const CHECK = "# none: package.json defines no test script";
export const IDEAS: Idea[] = [
  {
    k: 1,
    frames: "<code>f-6</code> slowKey and <code>f-5</code> the comparator (report.js:12), on <code>perf-report-flame.html</code>",
    title: "Build each sort key once",
    diff: `--- a/report.js
+++ b/report.js
@@ -11,3 +11,4 @@
 export function sortRows(rows) {
-  return rows.slice().sort((a, b) => slowKey(a).localeCompare(slowKey(b)));
+  const keys = new Map(rows.map((r) => [r, slowKey(r)]));
+  return rows.slice().sort((a, b) => keys.get(a).localeCompare(keys.get(b)));
 }`,
    saves: "slowKey runs 4 000 times instead of about 90 000: most of its 30 %, and part of the comparator's.",
    gain: 5,
    cost: 1,
    rec: "try",
  },
  {
    k: 2,
    frames: "<code>f-5</code> the comparator: <code>localeCompare</code>",
    title: "Compare keys with &lt; instead of localeCompare",
    diff: `--- a/report.js
+++ b/report.js
@@ -12 +12 @@
-  return rows.slice().sort((a, b) => slowKey(a).localeCompare(slowKey(b)));
+  return rows.slice().sort((a, b) => (slowKey(a) < slowKey(b) ? -1 : 1));`,
    saves: "The keys are digits only, so the order is the same; saves the locale work, a few % on its own.",
    gain: 2,
    cost: 2,
    rec: "later",
  },
];
export const TRIES_RUNNING: TryRow[] = [{ k: 1, title: "Build each sort key once", before: 233, after: null, check: "running" }];
export const TRIES_DONE: TryRow[] = [{ k: 1, title: "Build each sort key once", before: 233, after: 61, check: "✓ none defined" }];
