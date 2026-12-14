import type { Asker } from "../../shared/protocol.js";
import { z } from "zod";
import { GENERATED_SCREEN, type ContractRowState, type ContractStore } from "../decisions/contract.js";
import type { Shot } from "./browser.js";
import type { Probe, ShootFn } from "./browser.js";
import { readResultsLog, writeDecisions } from "../decisions/decisions.js";
import { CODE_CSS, pickHead, renderCode, type CodeChange } from "./compare-code.js";
import type { SessionFiles } from "../session/session-files.js";
import type { ScreenBroker } from "./show-screen.js";
import { escapeHtml } from "../util/escape-html.js";
import { diffPngs, SHOT_HEIGHT, type Diff } from "../util/png-diff.js";

const MAX_WIDTHS = 3;

export const CompareInputSchema = z.strictObject({
  screen: z.string(),
  url: z.string().max(2000),
  widths: z.array(z.number().int().min(320).max(2560)).min(1).max(MAX_WIDTHS).optional(),
  themes: z.array(z.enum(["light", "dark"])).min(1).max(2).optional(),
});
export type CompareInput = z.infer<typeof CompareInputSchema>;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The page to compare must be a plain http(s) URL on this machine: no userinfo, and a hostname that is
 * exactly localhost, 127.0.0.1 or [::1]. Returns the parsed URL or throws with the reason.
 */
export function checkCompareUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`"${raw}" is not a URL`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`url must be http or https, got ${u.protocol}`);
  if (u.username || u.password) throw new Error("url must not carry a user name or password");
  if (!LOOPBACK.has(u.hostname)) throw new Error(`url must be on this machine (localhost, 127.0.0.1 or [::1]), got ${u.hostname}`);
  return u;
}

const portOf = (u: URL) => Number(u.port || (u.protocol === "https:" ? 443 : 80));

export type RowCheck = { id: string; label: string; selector: string; ok: boolean; why: string; page: Probe; mockup: Probe };

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const wantDark = (look: string) => (/\bdark\b/i.test(look) ? true : /\blight\b/i.test(look) ? false : null);

/** What checkRow reads of a contract row. */
export type CheckableRow = Pick<ContractRowState, "id" | "label" | "look" | "selector">;

/** A contract row with a selector, judged on the running page: its label text, and dark or light. */
export function checkRow(row: CheckableRow, page: Probe, mockup: Probe): RowCheck {
  const base = { id: row.id, label: row.label, selector: row.selector!, page, mockup };
  if (!page) return { ...base, ok: false, why: "not found on the page" };
  if (row.label && !norm(page.text).includes(norm(row.label))) return { ...base, ok: false, why: `text is "${page.text}"` };
  const dark = wantDark(row.look);
  if (dark !== null && page.luminance !== null && page.luminance < 0.4 !== dark) return { ...base, ok: false, why: dark ? "light, not dark" : "dark, not light" };
  return { ...base, ok: true, why: "" };
}

export type CompareDeps = {
  broker: ScreenBroker;
  contracts: ContractStore;
  files: SessionFiles;
  shoot: ShootFn;
  /** Absolute cap URL of a shown screen, built server-side from its id. */
  mockupUrl: (screenId: string) => string;
  /** The app's and the screen listener's ports: never compared. */
  reservedPorts: () => number[];
  /** Origins the user allowed this session. */
  approvedOrigins: Set<string>;
  /** Approval card for a new origin; true when the user allows it. */
  askOrigin: (origin: string) => Promise<boolean>;
  head: () => Promise<string | null>;
  /** The code changed since a commit (compare-code.ts `codeSince` at the repository root); absent: no Code section. */
  code?: (base: string) => Promise<CodeChange | null>;
};

type Pair = { width: number; theme: "light" | "dark"; mockup: string; page: string; diffFile: string; diff: Omit<Diff, "diff"> };

export type CompareResult =
  | { status: "sent"; file: string; approved: boolean; pairs: { width: number; theme: string; percent: number; grid: number[][] }[]; rows: { id: string; ok: boolean; why: string }[]; message: string; choices: string[] }
  | { status: "superseded" | "cancelled"; file: string };

export type ShotPair = { width: number; theme: "light" | "dark"; mockupPng: Buffer; pagePng: Buffer; diffPng: Buffer; diff: Omit<Diff, "diff"> };

export type RunCompareInput = {
  shoot: ShootFn;
  /** Where the browser opens the mockup. */
  mockupUrl: string;
  /** The page, already checked with checkCompareUrl. */
  page: URL;
  widths: number[];
  themes: ("light" | "dark")[];
  /** Contract rows; those with a selector are probed on both and judged on the first pair. */
  rows: CheckableRow[];
  /** Ports the page may not land on (vc's own). */
  reservedPorts: () => number[];
};

/**
 * The headless part of a compare: shoots the mockup and the page at every width and theme, diffs each
 * pair, and judges the rows with selectors on the first pair. Throws when the page redirects off this
 * machine or onto a reserved port. compare_screen and `vc check --url` both use it.
 */
export async function runCompare(o: RunCompareInput): Promise<{ pairs: ShotPair[]; rows: RowCheck[] }> {
  const probeRows = o.rows.filter((r) => r.selector);
  const selectors = [...new Set(probeRows.map((r) => r.selector!))];
  const pairs: ShotPair[] = [];
  let rows: RowCheck[] = [];
  for (const width of o.widths) {
    for (const theme of o.themes) {
      const opts = { width, height: SHOT_HEIGHT, theme, selectors };
      const mock: Shot = await o.shoot(o.mockupUrl, { ...opts, kind: "mockup" });
      const page: Shot = await o.shoot(o.page.href, { ...opts, kind: "page" });
      const landed = (() => {
        try {
          return checkCompareUrl(page.finalUrl);
        } catch {
          return null;
        }
      })();
      if (!landed || o.reservedPorts().includes(portOf(landed))) throw new Error(`The page redirected off this machine (to ${page.finalUrl}); nothing was compared.`);
      const { diff: diffPng, ...summary } = diffPngs(mock.png, page.png);
      pairs.push({ width, theme, mockupPng: mock.png, pagePng: page.png, diffPng, diff: summary });
      if (pairs.length === 1) rows = probeRows.map((r) => checkRow(r, page.probes[r.selector!] ?? null, mock.probes[r.selector!] ?? null));
    }
  }
  return { pairs, rows };
}

/** compare_screen: screenshots the mockup and the running page, diffs them, and asks the user to approve. */
export async function compareScreen(deps: CompareDeps, raw: unknown, asker?: Asker): Promise<CompareResult> {
  const parsed = CompareInputSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`compare_screen input: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`);
  const { screen, url } = parsed.data;
  const widths = [...new Set(parsed.data.widths ?? [1280])];
  const themes = [...new Set(parsed.data.themes ?? ["light" as const])];
  if (GENERATED_SCREEN.test(screen)) throw new Error("screen must be a mockup you showed, not a contract or compare screen");
  const mockupId = deps.broker.idOf(screen);
  if (!mockupId) throw new Error(`${screen} has not been shown in this session`);
  const target = checkCompareUrl(url);
  if (deps.reservedPorts().includes(portOf(target))) throw new Error("url is vc's own app; point it at the page you built");
  if (!deps.approvedOrigins.has(target.origin)) {
    if (!(await deps.askOrigin(target.origin))) throw new Error(`The user did not allow screenshots of ${target.origin}.`);
    deps.approvedOrigins.add(target.origin);
  }

  const contract = deps.contracts.get(screen);
  const stem = screen.replace(/\.html$/, "").slice(0, 60);
  // The screen file is written only after the shots, so the number is held here until this compare
  // ends: a second compare of the same mockup meanwhile takes the next one.
  let n = 1;
  const key = (k: number) => `${deps.files.dir}\0compare-${stem}-${k}.html`;
  while (deps.files.hasScreen(`compare-${stem}-${n}.html`) || takenNumbers.has(key(n))) n++;
  const file = `compare-${stem}-${n}.html`;
  takenNumbers.add(key(n));
  try {
    return await compareAs(deps, asker, { screen, target, widths, themes, contract, stem, n, file, mockupId });
  } finally {
    takenNumbers.delete(key(n));
  }
}

/** Compare screen names a running compare holds: `<session folder>\0<file>`. */
const takenNumbers = new Set<string>();

type CompareRun = { screen: string; target: URL; widths: number[]; themes: ("light" | "dark")[]; contract: ReturnType<CompareDeps["contracts"]["get"]>; stem: string; n: number; file: string; mockupId: string };

async function compareAs(deps: CompareDeps, asker: Asker | undefined, { screen, target, widths, themes, contract, stem, n, file, mockupId }: CompareRun): Promise<CompareResult> {

  const run = await runCompare({ shoot: deps.shoot, mockupUrl: deps.mockupUrl(mockupId), page: target, widths, themes, rows: contract?.rows ?? [], reservedPorts: deps.reservedPorts });
  const pairs: Pair[] = run.pairs.map((p) => {
    const base = `compare-${stem}-${n}-${p.width}-${p.theme}`;
    deps.files.writeFile(`${base}-mockup.png`, p.mockupPng);
    deps.files.writeFile(`${base}-page.png`, p.pagePng);
    deps.files.writeFile(`${base}-diff.png`, p.diffPng);
    return { width: p.width, theme: p.theme, mockup: `${base}-mockup.png`, page: `${base}-page.png`, diffFile: `${base}-diff.png`, diff: p.diff };
  });
  const rows = run.rows;

  // The code beside the pixels: what changed since the mockup was picked (its pick line's head).
  const base = pickHead([...deps.files.inherited, ...readResultsLog(deps.files.dir)], screen);
  const code = base && deps.code ? await deps.code(base).catch(() => null) : null;
  const codeFile = code ? `compare-${stem}-${n}-code.json` : null;
  if (code && codeFile) deps.files.writeFile(codeFile, Buffer.from(JSON.stringify(code)));

  if (contract && (contract.state === "agreed" || contract.state === "built")) deps.contracts.advance(screen, "compared");
  const outcome = await deps.broker.show(file, renderCompare(screen, target.href, pairs, rows, base && deps.code ? code : undefined), undefined, { asker });
  if (outcome.status !== "sent") return { status: outcome.status, file };

  // Only the user's pick on this generated screen approves; the choice names are the server's own.
  const choices = outcome.result.choices;
  const approved = choices.includes("approve") && !choices.includes("needs-work");
  if (approved) {
    const head = await deps.head().catch(() => null);
    if (deps.contracts.get(screen)) deps.contracts.advance(screen, "approved");
    // What the decision record and `vc check` need to redo this compare: the page path, sizes and scores.
    deps.files.appendLog({
      type: "compare-approved",
      screen,
      compare: file,
      head,
      path: target.pathname + target.search + target.hash,
      widths,
      themes,
      pairs: pairs.map((p) => ({ width: p.width, theme: p.theme, percent: p.diff.percent })),
      ...(code && codeFile ? { code: { base: code.base, file: codeFile, files: code.files.map((f) => f.path) } } : {}),
      timestamp: Date.now(),
    });
    try {
      writeDecisions(deps.files.dir, deps.files.inherited);
    } catch {
      // the pick lines are the record; decisions.md is rebuilt on the next send
    }
  }
  return {
    status: "sent",
    file,
    approved,
    pairs: pairs.map((p) => ({ width: p.width, theme: p.theme, percent: p.diff.percent, grid: p.diff.grid })),
    rows: rows.map((r) => ({ id: r.id, ok: r.ok, why: r.why })),
    message: outcome.result.message,
    choices,
  };
}

/** The generated compare screen: side by side, onion skin and swipe (range inputs → CSS variables), diff and scores. */
/**
 * `code`: the Code section's changes; null when git could not tell (the section says so); undefined when
 * the mockup has no pick with a commit to diff from (no section).
 */
export function renderCompare(screen: string, url: string, pairs: Pair[], rows: RowCheck[], code?: CodeChange | null): string {
  const img = (file: string, alt: string, cls = "") => `<img class="${cls}" src="files/${escapeHtml(file)}" alt="${escapeHtml(alt)}">`;
  const grid = (g: number[][]) =>
    `<table class="cmp-grid">${g.map((row) => `<tr>${row.map((v) => `<td class="${v >= 98 ? "cmp-ok" : v >= 90 ? "cmp-warn" : "cmp-bad"}">${v}%</td>`).join("")}</tr>`).join("")}</table>`;
  const sections = pairs
    .map(
      (p, i) => `<section class="section">
<h3>${p.width} px · ${p.theme} · ${p.diff.percent}% match${p.diff.sizeMismatch ? " (cut to the shared size)" : ""}</h3>
<div class="cmp-side"><figure>${img(p.mockup, "Mockup")}<figcaption>Mockup</figcaption></figure><figure>${img(p.page, "Running page")}<figcaption>Running page</figcaption></figure></div>
${
  i === 0
    ? `<div class="cmp-stack cmp-onion">${img(p.mockup, "Mockup")}${img(p.page, "Running page", "cmp-top")}</div>
<label>Onion skin: page opacity <input type="range" name="onion" min="0" max="100" value="50" data-unit="%"></label>
<div class="cmp-stack cmp-swipe">${img(p.mockup, "Mockup")}${img(p.page, "Running page", "cmp-top")}</div>
<label>Swipe: page shown from the left <input type="range" name="swipe" min="0" max="100" value="50" data-unit="%"></label>`
    : ""
}
<div class="cmp-diff"><figure>${img(p.diffFile, "Differences in red")}<figcaption>Differences in red</figcaption></figure>${grid(p.diff.grid)}</div>
</section>`,
    )
    .join("\n");
  const rowTable = rows.length
    ? `<section class="section"><h3>Build contract rows</h3><table class="cmp-rows"><thead><tr><th></th><th>Row</th><th>Label</th><th>Selector</th><th>Found on the page</th></tr></thead><tbody>${rows
        .map(
          (r) =>
            `<tr><td>${r.ok ? "✓" : "✗"}</td><td>${escapeHtml(r.id)}</td><td>${escapeHtml(r.label)}</td><td><code>${escapeHtml(r.selector)}</code></td><td>${escapeHtml(r.ok ? (r.page?.text ?? "") : r.why)}</td></tr>`,
        )
        .join("")}</tbody></table></section>`
    : "";
  const codeSection =
    code === undefined
      ? ""
      : `<section class="section"><h3>Code</h3>${code ? renderCode(code, "code") : '<p class="code-sum">Git could not list the changes since the pick.</p>'}</section>`;
  return `<style>
${CODE_CSS}
.cmp-side{display:flex;gap:12px}.cmp-side figure{flex:1;margin:0}.cmp-side img,.cmp-diff img{width:100%;border:1px solid #d2d2d7}
.cmp-stack{position:relative;margin:8px 0;border:1px solid #d2d2d7}.cmp-stack img{display:block;width:100%}
.cmp-stack .cmp-top{position:absolute;inset:0}
.cmp-onion .cmp-top{opacity:calc(var(--onion-n, 50) / 100)}
.cmp-swipe .cmp-top{clip-path:inset(0 calc(100% - var(--swipe-n, 50) * 1%) 0 0)}
.cmp-diff{display:flex;gap:12px;align-items:flex-start}.cmp-diff figure{flex:1;margin:0}
.cmp-grid{border-collapse:collapse;font-size:12px}.cmp-grid td{border:1px solid #d2d2d7;padding:6px 10px;text-align:right}
.cmp-ok{background:#e8f8ec}.cmp-warn{background:#fff4e0}.cmp-bad{background:#ffe5e3}
.cmp-rows{width:100%;border-collapse:collapse;font-size:13px}.cmp-rows td,.cmp-rows th{border-bottom:1px solid #e5e5ea;padding:4px 6px;text-align:left}
figcaption{font-size:12px;color:#6e6e73}
</style>
<h2>Compare: ${escapeHtml(screen)}</h2>
<p class="subtitle">The agreed mockup against <code>${escapeHtml(url)}</code>. Approve only when the build matches.</p>
${sections}
${rowTable}
${codeSection}
<div class="options">
<div class="option" data-choice="approve"><div class="content"><h3>Approve</h3><p>The build matches the mockup.</p></div></div>
<div class="option" data-choice="needs-work"><div class="content"><h3>Needs work</h3><p>Say what to fix in the note.</p></div></div>
</div>`;
}
