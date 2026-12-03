import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { z } from "zod";
import { escapeHtml, GENERATED_SCREEN, type ContractRowState, type ContractStore } from "./contract.js";
import type { Probe, ShootFn } from "./browser.js";
import { writeDecisions } from "./decisions.js";
import type { SessionFiles } from "./session-files.js";
import type { ScreenBroker } from "./show-screen.js";

/** Every shot is this tall; widths come from the call. */
export const SHOT_HEIGHT = 900;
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

export type Diff = { width: number; height: number; percent: number; grid: number[][]; diff: Buffer; sizeMismatch: boolean };

function crop(img: PNG, width: number, height: number): PNG {
  if (img.width === width && img.height === height) return img;
  const out = new PNG({ width, height });
  PNG.bitblt(img, out, 0, 0, width, height, 0, 0);
  return out;
}

/**
 * Pixel diff of two PNGs, cut to the size they share first (pixelmatch needs equal sizes).
 * `percent` is how much matches overall; `grid` the same per third of the width and height.
 */
export function diffPngs(a: Buffer, b: Buffer): Diff {
  const ia = PNG.sync.read(a);
  const ib = PNG.sync.read(b);
  const width = Math.min(ia.width, ib.width);
  const height = Math.min(ia.height, ib.height);
  const ca = crop(ia, width, height);
  const cb = crop(ib, width, height);
  const out = new PNG({ width, height });
  const bad = pixelmatch(ca.data, cb.data, out.data, width, height, { threshold: 0.1 });
  const cells = [0, 1, 2].map(() => [0, 0, 0]);
  const sizes = [0, 1, 2].map(() => [0, 0, 0]);
  for (let y = 0; y < height; y++) {
    const gy = Math.min(2, Math.floor((y * 3) / height));
    for (let x = 0; x < width; x++) {
      const gx = Math.min(2, Math.floor((x * 3) / width));
      sizes[gy]![gx]! += 1;
      const i = (y * width + x) * 4;
      if (out.data[i] === 255 && out.data[i + 1] === 0 && out.data[i + 2] === 0) cells[gy]![gx]! += 1;
    }
  }
  const pct = (bad: number, all: number) => (all ? Math.round((1 - bad / all) * 1000) / 10 : 100);
  return {
    width,
    height,
    percent: pct(bad, width * height),
    grid: cells.map((row, gy) => row.map((n, gx) => pct(n, sizes[gy]![gx]!))),
    diff: PNG.sync.write(out),
    sizeMismatch: ia.width !== ib.width || ia.height !== ib.height,
  };
}

export type RowCheck = { id: string; label: string; selector: string; ok: boolean; why: string; page: Probe; mockup: Probe };

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const wantDark = (look: string) => (/\bdark\b/i.test(look) ? true : /\blight\b/i.test(look) ? false : null);

/** A contract row with a selector, judged on the running page: its label text, and dark or light. */
export function checkRow(row: ContractRowState, page: Probe, mockup: Probe): RowCheck {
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
};

type Pair = { width: number; theme: "light" | "dark"; mockup: string; page: string; diffFile: string; diff: Omit<Diff, "diff"> };

export type CompareResult =
  | { status: "sent"; file: string; approved: boolean; pairs: { width: number; theme: string; percent: number; grid: number[][] }[]; rows: { id: string; ok: boolean; why: string }[]; message: string; choices: string[] }
  | { status: "superseded" | "cancelled"; file: string };

/** compare_screen: screenshots the mockup and the running page, diffs them, and asks the user to approve. */
export async function compareScreen(deps: CompareDeps, raw: unknown): Promise<CompareResult> {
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
  const probeRows = (contract?.rows ?? []).filter((r) => r.selector);
  const selectors = [...new Set(probeRows.map((r) => r.selector!))];
  const stem = screen.replace(/\.html$/, "").slice(0, 60);
  let n = 1;
  while (deps.files.hasScreen(`compare-${stem}-${n}.html`)) n++;
  const file = `compare-${stem}-${n}.html`;

  const pairs: Pair[] = [];
  let rows: RowCheck[] = [];
  for (const width of widths) {
    for (const theme of themes) {
      const opts = { width, height: SHOT_HEIGHT, theme, selectors };
      const mock = await deps.shoot(deps.mockupUrl(mockupId), { ...opts, kind: "mockup" });
      const page = await deps.shoot(target.href, { ...opts, kind: "page" });
      const landed = (() => {
        try {
          return checkCompareUrl(page.finalUrl);
        } catch {
          return null;
        }
      })();
      if (!landed || deps.reservedPorts().includes(portOf(landed))) throw new Error(`The page redirected off this machine (to ${page.finalUrl}); nothing was compared.`);
      const d = diffPngs(mock.png, page.png);
      const base = `compare-${stem}-${n}-${width}-${theme}`;
      deps.files.writeFile(`${base}-mockup.png`, mock.png);
      deps.files.writeFile(`${base}-page.png`, page.png);
      deps.files.writeFile(`${base}-diff.png`, d.diff);
      const { diff: _, ...summary } = d;
      pairs.push({ width, theme, mockup: `${base}-mockup.png`, page: `${base}-page.png`, diffFile: `${base}-diff.png`, diff: summary });
      // Rows are judged on the first pair (the first width and theme).
      if (pairs.length === 1) rows = probeRows.map((r) => checkRow(r, page.probes[r.selector!] ?? null, mock.probes[r.selector!] ?? null));
    }
  }

  if (contract && (contract.state === "agreed" || contract.state === "built")) deps.contracts.advance(screen, "compared");
  const outcome = await deps.broker.show(file, renderCompare(screen, target.href, pairs, rows));
  if (outcome.status !== "sent") return { status: outcome.status, file };

  // Only the user's pick on this generated screen approves; the choice names are the server's own.
  const choices = outcome.result.choices;
  const approved = choices.includes("approve") && !choices.includes("needs-work");
  if (approved) {
    const head = await deps.head().catch(() => null);
    if (deps.contracts.get(screen)) deps.contracts.advance(screen, "approved");
    deps.files.appendLog({ type: "compare-approved", screen, compare: file, head, timestamp: Date.now() });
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
export function renderCompare(screen: string, url: string, pairs: Pair[], rows: RowCheck[]): string {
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
  return `<style>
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
<div class="options">
<div class="option" data-choice="approve"><div class="content"><h3>Approve</h3><p>The build matches the mockup.</p></div></div>
<div class="option" data-choice="needs-work"><div class="content"><h3>Needs work</h3><p>Say what to fix in the note.</p></div></div>
</div>`;
}
