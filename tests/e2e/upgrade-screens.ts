/**
 * /vc:upgrade's screens on the fixture repo (`tests/fixtures/upgrade-repo`), in the markup its SKILL.md
 * asks for: the overview of bumps and batches, package cards `u<k>` with Upgrade / Batch / Pin / Skip
 * (`_shared/cards.md`), the plan screen with the exact commands per batch `b<k>`, and the `wait: false`
 * run board. The e2e and the docs screenshots both use them.
 */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const UPGRADE_STYLE = `<style>
  .wf-counts{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:10px 0}
  .wf-count{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:10px 12px}
  .wf-count b{display:block;font-size:22px}
  .wf-count span{font-size:13px;color:var(--text-secondary)}
  .wf-card,.wf-batch{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:0 0 14px}
  .wf-card h3.wf-title,.wf-batch h3{margin:0 0 6px;font-size:15px}
  .wf-card p,.wf-batch p,.wf-card li{font-size:13px;margin:4px 0}
  .wf-card ul{margin:4px 0;padding-left:20px}
  .wf-bump{display:inline-block;font-size:11px;font-weight:600;text-transform:uppercase;border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:middle;background:#e5e7eb;color:#1d1d1f}
  .wf-bump.major{background:#fde2e1;color:#8a1c14}
  .wf-cmd,.wf-out{font-family:ui-monospace,monospace;font-size:12px;white-space:pre;overflow-x:auto;margin:6px 0;background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:6px;padding:6px 10px}
  .wf-out{max-height:220px}
  .wf-card .options{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
  .wf-note{display:block;margin-top:8px;font-size:13px}
  .wf-note textarea{width:100%;box-sizing:border-box}
  .wf-state{font-weight:600}
  .wf-ok{color:#1a7f37}
  .wf-bad{color:#b42318}
</style>`;

export type Outdated = Record<string, { current: string; wanted: string; latest: string; dependent?: string; location?: string }>;
export type Bump = "patch" | "minor" | "major";
export type Pkg = { k: number; name: string; dev: boolean; from: string; to: string; bump: Bump };

const parts = (v: string) => v.split("-")[0]!.split(".").map(Number) as [number, number, number];

/** -1, 0 or 1, as semver orders release versions (pre-release tags are not compared). */
export function cmp(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  return 0;
}

export function bump(from: string, to: string): Bump {
  const [a, b] = [parts(from), parts(to)];
  return a[0] !== b[0] ? "major" : a[1] !== b[1] ? "minor" : "patch";
}

/** SKILL.md's rule for what may go into a command: a plain package name and an exact version. */
export const safeName = (n: string) => /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(n);
export const safeVersion = (v: string) => /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v);

/** Step 1: the outdated list as cards, `u<k>` by name, current → latest. */
export function packages(outdated: Outdated, devDeps: Record<string, string>): Pkg[] {
  return Object.keys(outdated)
    .sort()
    .map((name, i) => {
      const o = outdated[name]!;
      return { k: i + 1, name, dev: name in devDeps, from: o.current, to: o.latest, bump: bump(o.current, o.latest) };
    });
}

const option = (value: string, letter: string, title: string, body: string, rec: "" | "low" | "medium" | "high" = "") =>
  `<div class="option" data-choice="${value}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ` <span class="recommended" data-confidence="${rec}">Recommended</span>` : ""}</h3><p>${body}</p></div></div>`;

/** Step 2, `upgrade-plan-overview.html`: counts by bump, the recommended batches, the pages. */
export function overviewScreen(pkgs: Pkg[]): string {
  const n = (b: Bump) => pkgs.filter((p) => p.bump === b);
  const count = (b: Bump, label: string) => {
    const ps = n(b);
    const dev = ps.filter((p) => p.dev).length;
    return `<div class="wf-count" id="c-${b}"><b>${ps.length}</b><span>${label}${dev ? `, ${dev} dev` : ""}</span></div>`;
  };
  const small = pkgs.filter((p) => p.bump !== "major");
  const majors = n("major");
  return `${UPGRADE_STYLE}
<h2>Outdated dependencies: ${pkgs.length}</h2>
<div class="recommend"><b>My recommendation: run the small batch first.</b> ${small.length} patch and minor bumps in one install, then each major on its own, so a red check points at one package.</div>
<div class="wf-counts">${count("patch", "patch")}${count("minor", "minor")}${count("major", "major")}</div>
<section class="wf-batch" id="batches"><h3>Batches</h3>
<ol>
<li>Patch and minor: ${small.map((p) => `<code>${esc(p.name)}</code>`).join(", ")}</li>
${majors.map((p) => `<li>Major, alone: <code>${esc(p.name)}</code> ${esc(p.from)} → ${esc(p.to)}</li>`).join("\n")}
</ol>
<p>Next: one page of package cards (<code>upgrade-plan-p1.html</code>), then the plan with the exact commands.</p>
</section>`;
}

export type Breaking = { change: string; uses: string[] };
export type CardInfo = { importers: string[]; breaking: Breaking[]; notes: string; risk: string };

const verdicts = (k: number, rec: "upgrade" | "batch") => `<div class="options">
    ${option(`u${k}-upgrade`, "U", "Upgrade", "To latest, in its own batch.", rec === "upgrade" ? "medium" : "")}
    ${option(`u${k}-batch`, "B", "Batch", "To latest, in the shared batch.", rec === "batch" ? "high" : "")}
    ${option(`u${k}-pin`, "P", "Pin", "Keep this version; say why.")}
    ${option(`u${k}-skip`, "S", "Skip", "Not this time.")}
  </div>`;

/** One package card: from → to, the breaking changes that touch the repo with file and line, the risk. */
export const packageCard = (p: Pkg, info: CardInfo) => `
<section class="wf-card" id="u${p.k}">
  <h3 class="wf-title">u${p.k}. <code>${esc(p.name)}</code> ${esc(p.from)} → ${esc(p.to)}<span class="wf-bump ${p.bump}">${p.bump}</span>${p.dev ? '<span class="wf-bump">dev</span>' : ""}</h3>
  ${
    info.breaking.length
      ? `<p><b>Breaking changes that touch this repo:</b></p><ul>${info.breaking.map((b) => `<li>${esc(b.change)}<br>${b.uses.map((u) => `<code>${esc(u)}</code>`).join("<br>")}</li>`).join("")}</ul>`
      : `<p><b>Breaking changes:</b> none in this range.</p>`
  }
  ${info.importers.length ? `<p><b>Imported in:</b> ${info.importers.map((f) => `<code>${esc(f)}</code>`).join(", ")}</p>` : ""}
  <p><b>Notes:</b> ${esc(info.notes)}</p>
  <p><b>Risk:</b> ${esc(info.risk)}</p>
  ${verdicts(p.k, p.bump === "major" ? "upgrade" : "batch")}
  <label class="wf-note">Note<textarea name="u${p.k}-note" rows="1"></textarea></label>
</section>`;

/** Step 3, `upgrade-plan-p<n>.html`: up to 15 package cards. */
export const packagesPage = (n: number, of: number, cards: [Pkg, CardInfo][]) => `${UPGRADE_STYLE}
<h2>Packages, page ${n} of ${of}</h2>
<p class="subtitle">Pick per card. Pin keeps a version on purpose: say why in the note.</p>
<div class="recommend"><b>My recommendation: batch the small bumps, upgrade express alone.</b> Express 5 removes <code>req.param()</code> and changes wildcard paths, and both are in <code>src/app.js</code>: two one-line changes, caught by the tests.</div>
${cards.map(([p, i]) => packageCard(p, i)).join("\n")}`;

export type Batch = { k: number; label: string; command: string; revert: string };
export const REVERT = "git checkout -- package.json package-lock.json && npm ci";

/** Step 4's batches from the picks: one shared batch for Batch, one per Upgrade; dev dependencies get `-D`. */
export function batches(pkgs: Pkg[], picks: string[]): Batch[] {
  const verdict = (p: Pkg) => picks.find((c) => c.startsWith(`u${p.k}-`))?.slice(`u${p.k}-`.length);
  const install = (ps: Pkg[]) => {
    for (const p of ps) if (!safeName(p.name) || !safeVersion(p.to)) throw new Error(`not a plain package or version: ${p.name}@${p.to}`);
    const spec = (dev: boolean) => ps.filter((p) => p.dev === dev).map((p) => `${p.name}@${p.to}`);
    return [spec(false).length ? `npm install ${spec(false).join(" ")}` : "", spec(true).length ? `npm install -D ${spec(true).join(" ")}` : ""].filter(Boolean).join(" && ");
  };
  const shared = pkgs.filter((p) => verdict(p) === "batch");
  const alone = pkgs.filter((p) => verdict(p) === "upgrade");
  const out: Omit<Batch, "k">[] = [];
  if (shared.length) out.push({ label: `Patch and minor: ${shared.map((p) => p.name).join(", ")}`, command: install(shared), revert: REVERT });
  for (const p of alone) out.push({ label: `${p.name} ${p.from} → ${p.to}`, command: install([p]), revert: REVERT });
  return out.map((b, i) => ({ k: i + 1, ...b }));
}

/** Step 4, `upgrade-plan-run.html`: the exact commands, the checks after each, the revert. */
export const planScreen = (bs: Batch[], checks: string[]) => `${UPGRADE_STYLE}
<h2>Upgrade plan: ${bs.length} batches</h2>
<p class="subtitle">Send runs these commands, batch by batch, exactly as shown, and stops at the first red check.</p>
<div class="recommend"><b>My recommendation: run it as shown.</b> The small batch first; express alone after it, so a red test points at express.</div>
${bs
  .map(
    (b) => `<section class="wf-batch" id="b${b.k}">
  <h3>b${b.k}. ${esc(b.label)}</h3>
  <pre class="wf-cmd">${esc(b.command)}</pre>
  <p><b>Then:</b> ${checks.map((c) => `<code>${esc(c)}</code>`).join(", ")}</p>
  <p><b>Revert:</b> <code>${esc(b.revert)}</code></p>
</section>`,
  )
  .join("\n")}`;

export type BatchState = { state: "waiting" | "running" | "ok" | "red" | "reverted"; checks?: { name: string; ok: boolean; output?: string }[] };

const STATE = { waiting: "waiting", running: "running…", ok: "✓", red: "✗", reverted: "reverted" } as const;

/** Step 5, `upgrade-plan-board.html` (`wait: false`): per batch its command and checks; on red, Fix / Revert / Stop. */
export function boardScreen(bs: Batch[], states: BatchState[]): string {
  const red = states.findIndex((s) => s.state === "red");
  const row = (b: Batch, s: BatchState) => `<section class="wf-batch" id="b${b.k}">
  <h3>b${b.k}. ${esc(b.label)} <span class="wf-state ${s.state === "ok" ? "wf-ok" : s.state === "red" ? "wf-bad" : ""}">${STATE[s.state]}</span></h3>
  <pre class="wf-cmd">${esc(b.command)}</pre>
  ${(s.checks ?? [])
    .map((c) => `<p id="b${b.k}-${c.name.replace(/[^a-z0-9]+/gi, "-")}"><span class="${c.ok ? "wf-ok" : "wf-bad"}">${c.ok ? "✓" : "✗"}</span> <code>${esc(c.name)}</code></p>${c.output ? `<pre class="wf-out">${esc(c.output.split("\n").slice(0, 40).join("\n"))}</pre>` : ""}`)
    .join("\n")}
</section>`;
  return `${UPGRADE_STYLE}
<h2>Upgrading: ${red >= 0 ? `stopped at b${red + 1}` : "running"}</h2>
<p class="subtitle">Runs the plan you sent, batch by batch. It stops at the first red check.</p>
${bs.map((b, i) => row(b, states[i]!)).join("\n")}
${
  red >= 0
    ? `<div class="recommend"><b>My recommendation: Fix.</b> The failure is the wildcard path the express card named; the fix is in <code>src/app.js</code>, shown on its own screen before any edit.</div>
<div class="options">
${option("run-fix", "F", "Fix", "Show the fix on a screen, then run the checks again.", "medium")}
${option("run-revert", "R", "Revert batch", `Run b${red + 1}'s revert command, then go on.`)}
${option("run-stop", "S", "Stop", "Leave the tree as it is.")}
</div>`
    : ""
}`;
}

// The fixture run: what step 1 finds for each package. The e2e checks the `uses` lines against `rg -n`.
export const PARAM_USE = 'src/app.js:6: res.json({ id: req.param("id") });';
export const WILDCARD_USE = 'src/app.js:9: app.get("/files/*", (req, res) => {';
export const CARD_INFO: Record<string, CardInfo> = {
  dotenv: { importers: ["src/config.js"], breaking: [], notes: "Fixes only.", risk: "Low: patch." },
  express: {
    importers: ["src/app.js"],
    breaking: [
      { change: "req.param(name) is removed (v5.0.0).", uses: [PARAM_USE] },
      { change: "A wildcard path needs a name: /*splat, not /* (v5.0.0).", uses: [WILDCARD_USE] },
    ],
    notes: "v4.21.2, v5.0.0, v5.1.0 from gh api repos/expressjs/express/releases.",
    risk: "Medium: two lines in src/app.js change; npm test loads both routes.",
  },
  typescript: { importers: [], breaking: [], notes: "Minor: stricter checks can add errors.", risk: "Low: dev only." },
  zod: { importers: ["src/config.js"], breaking: [], notes: "Minor: new methods.", risk: "Low." },
};
