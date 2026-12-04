/**
 * /vc:postmortem's screens on the fixture incident (a bad commit, its revert, and a pasted log), in
 * the markup its SKILL.md asks for: the timeline (rows `t<k>` with editable time and text, a field for
 * missing events), causes (event boxes `t<k>` above factor cards `f<k>` with a weight slider and
 * Root / Contributing / Not a factor, for "this caused that" arrows), and actions (cards `a<k>` with
 * Do / Change / Drop, an owner and a due date). The e2e and the docs screenshots both use them.
 */

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export const POSTMORTEM_STYLE = `<style>
  .wf-timeline{display:grid;gap:6px;margin-bottom:18px}
  .wf-row{display:grid;grid-template-columns:44px 56px 64px 1fr;align-items:baseline;gap:8px;background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:7px 12px;font-size:13px}
  .wf-row b{color:var(--text-secondary);font-weight:600}
  .wf-time{font-family:ui-monospace,monospace}
  .wf-src{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-secondary)}
  .wf-row code{font-size:12px}
  .wf-lane{margin:0 0 28px}
  .wf-lane h3{margin:0 0 8px;font-size:13px;color:var(--text-secondary)}
  #l-events{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}
  #l-events h3{grid-column:1/-1;margin:0}
  .wf-event{background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:6px;padding:8px 10px;font-size:13px}
  .wf-event b{display:inline-block;min-width:24px}
  .wf-card{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:0 0 14px}
  .wf-card h3.wf-title{margin:0 0 6px;font-size:15px}
  .wf-card p{font-size:13px;margin:4px 0}
  .wf-card .options{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .wf-sliders{display:flex;gap:24px;font-size:13px;margin:6px 0 8px}
  .wf-sliders label{display:flex;align-items:center;gap:6px}
  .wf-who{display:flex;gap:16px;font-size:13px;margin-top:8px}
  .wf-who label{display:flex;align-items:center;gap:6px}
  .wf-note{display:block;margin-top:8px;font-size:13px}
  .wf-note textarea,.wf-field textarea{width:100%;box-sizing:border-box}
</style>`;

const option = (value: string, letter: string, title: string, body: string, rec: "" | "low" | "medium" | "high" = "") =>
  `<div class="option" data-choice="${value}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ` <span class="recommended" data-confidence="${rec}">Recommended</span>` : ""}</h3><p>${body}</p></div></div>`;

export type Event = { k: number; time: string; source: "git" | "deploy" | "log" | "alert" | "chat"; what: string };

/** Step 2, `postmortem-<id>-timeline.html`: one row per event, time and text editable in place. */
export function timelineScreen(title: string, events: Event[]): string {
  const row = (e: Event) => `<div class="wf-row" id="t${e.k}"><b>t${e.k}</b><span class="wf-time" id="t${e.k}-time" data-editable>${esc(e.time)}</span><span class="wf-src">${e.source}</span><span id="t${e.k}-text" data-editable>${e.what}</span></div>`;
  return `${POSTMORTEM_STYLE}
<h2>${title}: timeline (UTC)</h2>
<p class="subtitle">Press Edit to correct a time or a line in place; comment on a row that is wrong; add what is missing below.</p>
<div class="wf-timeline">
${events.map(row).join("\n")}
</div>
<label class="wf-field section"><div class="label">Missing events, one per line: time, then what happened</div><textarea name="missing" rows="3" placeholder="14:20 Support reported double charges"></textarea></label>`;
}

export type Factor = { k: number; title: string; why: string; events: string; weight: number; rec: "root" | "contributing" | "notfactor" };

const factorCard = (f: Factor) => `
<section class="wf-card" id="f${f.k}">
  <h3 class="wf-title">f${f.k}. ${f.title}</h3>
  <p>${f.why}</p>
  <p><b>Events:</b> ${f.events}</p>
  <div class="wf-sliders"><label>Weight <input type="range" name="f${f.k}-weight" min="1" max="5" value="${f.weight}"></label></div>
  <div class="options">
    ${option(`f${f.k}-root`, "R", "Root", "Without it, no incident.", f.rec === "root" ? "medium" : "")}
    ${option(`f${f.k}-contributing`, "C", "Contributing", "Made it worse or longer.", f.rec === "contributing" ? "medium" : "")}
    ${option(`f${f.k}-notfactor`, "–", "Not a factor", "Leave it out; say why.", f.rec === "notfactor" ? "medium" : "")}
  </div>
  <label class="wf-note">Note<textarea name="f${f.k}-note" rows="1"></textarea></label>
</section>`;

/** Step 3, `postmortem-<id>-causes.html`: event boxes above factor cards, so arrows run between them. */
export function causesScreen(title: string, events: Event[], factors: Factor[], rec: string): string {
  return `${POSTMORTEM_STYLE}
<h2>${title}: what caused what</h2>
<p class="subtitle">Draw an arrow from a cause to what it caused (event or factor). Move a weight where mine is off, and pick per factor.</p>
<div class="recommend"><b>My recommendation:</b> ${rec}</div>
<section class="wf-lane" id="l-events"><h3>Events</h3>
${events.map((e) => `<div class="wf-event" id="t${e.k}"><b>t${e.k}</b> <span class="wf-time">${esc(e.time)}</span> ${e.what}</div>`).join("\n")}
</section>
<section class="wf-lane" id="l-factors"><h3>Factors</h3>
${factors.map(factorCard).join("\n")}
</section>`;
}

export type Action = { k: number; what: string; answers: string; rec: "do" | "change" | "drop" };

const actionCard = (a: Action) => `
<section class="wf-card" id="a${a.k}">
  <h3 class="wf-title">a${a.k}. ${a.what}</h3>
  <p><b>Answers:</b> ${a.answers}</p>
  <div class="options">
    ${option(`a${a.k}-do`, "✓", "Do", "Keep it as written.", a.rec === "do" ? "medium" : "")}
    ${option(`a${a.k}-change`, "~", "Change", "Say how in the note.", a.rec === "change" ? "medium" : "")}
    ${option(`a${a.k}-drop`, "✕", "Drop", "Not worth it; say why.", a.rec === "drop" ? "medium" : "")}
  </div>
  <div class="wf-who">
    <label>Owner <input type="text" name="a${a.k}-owner" placeholder="team or role"></label>
    <label>Due <input type="date" name="a${a.k}-due"></label>
  </div>
  <label class="wf-note">Note<textarea name="a${a.k}-note" rows="1"></textarea></label>
</section>`;

/** Step 4, `postmortem-<id>-actions.html`: one card per action, each naming the factor it answers. */
export const actionsScreen = (title: string, actions: Action[], rec: string) => `${POSTMORTEM_STYLE}
<h2>${title}: actions</h2>
<p class="subtitle">Pick per action, and give each one you keep an owner and a due date.</p>
<div class="recommend"><b>My recommendation:</b> ${rec}</div>
${actions.map(actionCard).join("\n")}`;

// The fixture incident: a price cache shipped at 14:02 and reverted at 14:28, as a pasted log shows it.
export const INCIDENT = "checkout-prices";
export const TITLE = "Checkout charged stale prices";

/** What the user pastes in step 1. It names a person; the screens name the role. */
export const PASTED_LOG = `2026-11-20T14:09:12Z ERROR checkout price mismatch cart=1999 charged=2499 sku=A12
2026-11-20T14:09:40Z ERROR checkout price mismatch cart=500 charged=650 sku=B07
2026-11-20T14:11:03Z ALERT checkout-errors above 5% for 2m, paging on-call
2026-11-20T14:14:27Z INFO pager acknowledged by dana@shop.example
2026-11-20T14:36:50Z INFO checkout-errors back to 0.1%`;

export const LOG_EVENTS: Event[] = [
  { k: 3, time: "14:09", source: "log", what: "First <code>price mismatch</code> errors in checkout (cart 19.99, charged 24.99)." },
  { k: 4, time: "14:11", source: "alert", what: "<code>checkout-errors</code> above 5% for 2 minutes; on-call paged." },
  { k: 5, time: "14:14", source: "log", what: "On-call acknowledged the page." },
  { k: 8, time: "14:36", source: "log", what: "<code>checkout-errors</code> back to 0.1%." },
];

export const FACTORS: Factor[] = [
  { k: 1, title: "The price cache is keyed by SKU only", why: "A price change does not reach checkout for up to 10 minutes, so the charge uses the old price.", events: "<code>t1</code>, <code>t3</code>", weight: 5, rec: "root" },
  { k: 2, title: "The alert watches error rate, not mismatches", why: "The first mismatch was at 14:09; the page went out at 14:11, after 2 minutes above 5%.", events: "<code>t3</code>, <code>t4</code>", weight: 3, rec: "contributing" },
  { k: 3, title: "The revert waited for the deploy queue", why: "Reverted at 14:28, deployed at 14:31; nothing rolls a deploy back without a new build.", events: "<code>t6</code>, <code>t7</code>", weight: 2, rec: "contributing" },
];
export const CAUSES_REC = "f1 is the root: every mismatch is a cached price. f2 and f3 made it longer, not possible. Weights are my estimate.";

export const ACTIONS: Action[] = [
  { k: 1, what: "Key the price cache by SKU and price-list version", answers: "<code>f1</code> (root)", rec: "do" },
  { k: 2, what: "Alert on the first price mismatch, not on error rate", answers: "<code>f2</code>", rec: "do" },
  { k: 3, what: "A one-command rollback to the previous deploy tag", answers: "<code>f3</code>", rec: "change" },
];
export const ACTIONS_REC = "Do a1 and a2: they close the root and cut detection to the first error. a3 is worth it as a runbook step before a new tool.";

/** The timeline's events, from the history (`git`, `deploy`) and the pasted log, by time. */
export function timelineEvents(history: { badSha: string; revertSha: string; tag1: string; tag2: string }): Event[] {
  return [
    { k: 1, time: "14:02", source: "git", what: `<code>${history.badSha}</code> checkout: cache prices for 10 minutes` },
    { k: 2, time: "14:05", source: "deploy", what: `<code>${history.tag1}</code> deployed with <code>${history.badSha}</code>` },
    ...LOG_EVENTS.slice(0, 3),
    { k: 6, time: "14:28", source: "git", what: `<code>${history.revertSha}</code> Revert "checkout: cache prices for 10 minutes"` },
    { k: 7, time: "14:31", source: "deploy", what: `<code>${history.tag2}</code> deployed with the revert` },
    LOG_EVENTS[3]!,
  ];
}
