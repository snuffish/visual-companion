/**
 * /vc:debug's first two screens on the fixture bug (`tests/fixtures/debug-bug`), in the markup its
 * SKILL.md asks for: fact boxes `e<k>` with a field for the user's facts, then hypothesis cards `h<k>`
 * (`_shared/cards.md`) with likelihood and test-cost sliders. The e2e and the docs screenshots both use them.
 */

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export const DEBUG_STYLE = `<style>
  .wf-facts{display:grid;gap:8px}
  .wf-fact{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:8px 12px}
  .wf-fact b{display:inline-block;min-width:28px;color:var(--text-secondary);font-weight:600}
  .wf-fact pre{font-family:ui-monospace,monospace;font-size:12px;white-space:pre;overflow-x:auto;margin:6px 0 0;background:#fff;border:1px solid var(--border);border-radius:6px;padding:6px 10px}
  .wf-card{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:0 0 14px}
  .wf-card h3.wf-cause{margin:0 0 6px;font-size:15px}
  .wf-ev{font-size:13px;margin:2px 0}
  .wf-sliders{display:flex;gap:24px;font-size:13px;margin:6px 0 8px}
  .wf-sliders label{display:flex;align-items:center;gap:6px}
  .wf-card .options{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .wf-note{display:block;margin-top:8px}
  .wf-note textarea,.wf-add textarea{width:100%;box-sizing:border-box}
</style>`;

export type Evidence = { symptom: string; repro: string; error: string; commits: string; source: string };

/** Step 1, `debug-<slug>-evidence.html`: one box per fact, each with its id. */
export function evidenceScreen(e: Evidence): string {
  const fact = (id: string, label: string, body: string, pre = false) =>
    `<div class="wf-fact" id="${id}"><b>${id}</b> ${label}${pre ? `<pre>${esc(body)}</pre>` : ` ${esc(body)}`}</div>`;
  return `${DEBUG_STYLE}
<h2>Debug: cart total is wrong</h2>
<p class="subtitle">Comment on a fact to correct it; add what you know below.</p>
<div class="wf-facts">
${fact("e1", "<b>Symptom:</b>", e.symptom)}
${fact("e2", "<b>Reproduce:</b>", e.repro)}
${fact("e3", "<b>Error:</b>", e.error, true)}
${fact("e4", "<b>Recent commits on cart.js:</b>", e.commits, true)}
${fact("e5", "<b>The loop in cart.js:</b>", e.source, true)}
</div>
<label class="wf-add section"><div class="label">Facts you know</div><textarea name="facts" rows="3" placeholder="For example: it broke after the discount change"></textarea></label>`;
}

const card = (k: number, cause: string, forIds: string, against: string, probe: string, likely: number, cost: number, rec = false) => `
<section class="wf-card" id="h${k}">
  <h3 class="wf-cause">h${k}. ${cause}</h3>
  <p class="wf-ev"><b>For:</b> ${forIds}</p>
  <p class="wf-ev"><b>Against:</b> ${against}</p>
  <p class="wf-ev"><b>Probe:</b> ${probe}</p>
  <div class="wf-sliders">
    <label>Likelihood <input type="range" name="h${k}-likelihood" min="1" max="5" value="${likely}"></label>
    <label>Test cost <input type="range" name="h${k}-cost" min="1" max="5" value="${cost}"></label>
  </div>
  <div class="options">
    <div class="option" data-choice="h${k}-probe"><div class="letter">P</div><div class="content"><h3>Probe${rec ? ' <span class="recommended" data-confidence="high">Recommended</span>' : ""}</h3><p>Plan a probe for it.</p></div></div>
    <div class="option" data-choice="h${k}-ruleout"><div class="letter">R</div><div class="content"><h3>Rule out</h3><p>Drop it; say why in the note.</p></div></div>
    <div class="option" data-choice="h${k}-unsure"><div class="letter">?</div><div class="content"><h3>Not sure</h3><p>Keep it for the next round.</p></div></div>
  </div>
  <label class="wf-note">Note<textarea name="h${k}-note" rows="1"></textarea></label>
</section>`;

/** Step 2, `debug-<slug>-hypotheses.html`: one card per hypothesis, the likeliest cheap one recommended. */
export const HYPOTHESES = `${DEBUG_STYLE}
<div class="recommend"><b>My recommendation: probe h1 first.</b> The loop stops one item early (<code>e5</code>), and a one-item cart totals 0 (<code>e3</code>), which only h1 explains. One <code>node</code> run settles it.</div>
<p class="subtitle">Pick per card, move the sliders where my estimate is off, add a note when you rule one out.</p>
${card(1, "The loop in <code>total()</code> skips the last item.", "<code>e3</code> (0 for one item), <code>e5</code> (<code>i &lt; items.length - 1</code>)", "none", "<code>node -e</code> printing <code>total()</code> of one and of two items.", 5, 1, true)}
${card(2, "A price arrives as a string, so the sum concatenates.", "<code>e1</code>", "<code>e3</code>: the result is 0, not a string", "log <code>typeof items[i].price</code> in the loop (<code>// vc-debug</code>).", 2, 2)}
${card(3, "The test fixture's quantities are wrong.", "none", "<code>e2</code>: the user saw it in the app too", "read <code>cart.test.mjs</code> against the app's cart.", 1, 1)}`;
