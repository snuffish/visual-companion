/**
 * /vc:circuit's screens on the fixture board (`tests/fixtures/circuit-repo`), in the markup its SKILL.md
 * asks for: a map (lanes `l-<sheet>`, a box `n-<ref>` per part with a row `n-<ref>--<pin>` per pin, a strip
 * of net chips `net-<name>`, signal nets as lines in one SVG layer after the lanes, `_shared/graph.md`),
 * then finding cards `f<k>` with Do / Change / Drop, the pins and nets each rests on, its evidence and
 * the risk of ordering as is (`_shared/cards.md`). The e2e and the docs screenshots use them.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Lowercase, anything but letters and digits as `-`. */
export const slug = (s: string) =>
  s
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
/** `/mcu/SDA` → `net-mcu-sda`, `+3V3` → `net-plus-3v3`: no leading `/`, a `+` written `plus-`. */
export const netId = (name: string) => `net-${slug(name.replace(/^\//, "").replace(/\+/g, "plus-"))}`;
/** `/power/` → `l-power`, the root `/` → `l-root`. */
export const laneId = (sheet: string) => `l-${slug(sheet) || "root"}`;

export type Pin = { num: string; name: string | null; type: string | null; net: string | null };
export type Part = { ref: string; value: string; footprint: string; sheet: string; datasheet: string | null; pins: Pin[] };
export type Net = { name: string; scope: "local" | "global"; unconnected: boolean; nodes: { ref: string; pin: string; name: string | null; type: string | null }[] };
export type Model = { tool: string | null; sheets: string[]; parts: Part[]; nets: Net[] };

// The helper's own function, as tests/plugin/flame.test.ts loads flame.mjs.
const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURE = join(HERE, "..", "fixtures", "circuit-repo");
const HELPER = join(HERE, "..", "..", "src", "plugin", "skills", "circuit", "netlist.mjs");
const mod = (await import(pathToFileURL(HELPER).href)) as { netlist: (text: string) => Model };
/** The fixture board's recorded netlist, through the helper. */
export const fixtureModel = (): Model => mod.netlist(readFileSync(join(FIXTURE, "board.net"), "utf8"));

const TYPE_WORDS: Record<string, string> = { power_in: "power input", power_out: "power output", no_connect: "no connect", open_collector: "open collector" };
const typeWords = (t: string | null) => (t ? (TYPE_WORDS[t] ?? t.replace(/_/g, " ")) : "");

const LANE_W = 330;
const BOX = { x: 12, top: 40, w: 300, head: 40, row: 19, pad: 6, gap: 22 };
const boxHeight = (p: Part) => BOX.head + p.pins.length * BOX.row + BOX.pad;

export const CIRCUIT_STYLE = `<style>
  .wf-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 10px}
  .wf-chip{font-family:ui-monospace,monospace;font-size:11.5px;border:1px solid #9fb1c7;border-radius:12px;padding:2px 9px;background:#fff;color:#1d1d1f}
  .wf-chip.wf-rail{background:#fde68a;border-color:#d4a72c;color:#713f12}
  .wf-chip.wf-open{background:#fee2e2;border-color:#e08a8a;color:#7f1d1d}
  .wf-chip small{color:#666;margin-left:4px}
  .wf-er{position:relative;background:#fff;color:#1d1d1f;font-size:12px;border:1px solid #dde3ea;border-radius:8px;overflow:hidden}
  .wf-lane{position:absolute;top:0;bottom:0;width:${LANE_W}px;box-sizing:border-box;border-right:1px solid #dde3ea;background:#f7f9fb}
  .wf-lane:last-of-type{border-right:0}
  .wf-lane h3{margin:0;padding:10px 14px;font-size:13px;color:#4a5568;font-family:ui-monospace,monospace}
  .wf-part{position:absolute;left:${BOX.x}px;width:${BOX.w}px;box-sizing:border-box;background:#fff;border:1px solid #9fb1c7;border-radius:6px;overflow:hidden}
  .wf-part header{height:${BOX.head}px;box-sizing:border-box;padding:4px 8px;background:#edf2f7;border-bottom:1px solid #cbd5e0}
  .wf-part header b{font-size:13px}
  .wf-part header small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#666;font-family:ui-monospace,monospace;font-size:10.5px}
  .wf-part ul{list-style:none;margin:0;padding:0 0 ${BOX.pad}px}
  .wf-pin{display:flex;justify-content:space-between;gap:6px;height:${BOX.row}px;line-height:${BOX.row}px;padding:0 8px;font-family:ui-monospace,monospace;font-size:11px;white-space:nowrap}
  .wf-pin i{font-style:normal;color:#666;overflow:hidden;text-overflow:ellipsis}
  .wf-pin.wf-nc i{color:#b91c1c;font-weight:700}
  .wf-pin.wf-by i{color:#2f855a}
  .wf-rels{position:absolute;inset:0;pointer-events:none}
  .wf-rels path{fill:none;stroke:#4a6fa5;stroke-width:1.4}
  .wf-card{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:0 0 14px}
  .wf-card h3.wf-title{margin:0 0 6px;font-size:15px}
  .wf-card p,.wf-card li{font-size:13px;margin:4px 0}
  .wf-card ul{margin:4px 0;padding-left:20px}
  .wf-tag{font-size:11px;font-weight:700;border-radius:3px;padding:1px 6px;background:#ddd6fe;color:#4c1d95}
  .wf-risk{border-collapse:collapse;font-size:13px;margin:6px 0 10px;width:100%}
  .wf-risk th{text-align:left;vertical-align:top;padding:3px 10px 3px 0;white-space:nowrap;width:80px}
  .wf-risk td{padding:3px 0}
  .wf-card .options{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .wf-note{display:block;margin-top:8px;font-size:13px}
  .wf-note textarea{width:100%;box-sizing:border-box}
</style>`;

/** Step 2, `circuit-<slug>-map.html`: a lane per sheet, a box per part, a row per pin, net chips above, signal nets as lines (≤ 12 parts). */
export function mapScreen(title: string, model: Model, why: string, opts: { lead?: string; header?: string; subtitle?: string } = {}): string {
  const lanes = model.sheets.filter((s) => model.parts.some((p) => p.sheet === s));
  const at = new Map<string, { x: number; y: number }>();
  for (const [i, lane] of lanes.entries()) {
    let y = BOX.top;
    for (const p of model.parts.filter((p) => p.sheet === lane)) {
      at.set(p.ref, { x: i * LANE_W + BOX.x, y });
      y += boxHeight(p) + BOX.gap;
    }
  }
  const byRef = new Map(model.parts.map((p) => [p.ref, p]));
  const height = Math.max(...model.parts.map((p) => at.get(p.ref)!.y + boxHeight(p))) + 18;
  const rowY = (ref: string, pin: string) => at.get(ref)!.y + BOX.head + byRef.get(ref)!.pins.findIndex((p) => p.num === pin) * BOX.row + BOX.row / 2;

  // Power and ground nets are chips and names on the rows; signal nets are lines, chained node to node.
  const isRail = (n: Net) => n.scope === "global" && !n.unconnected;
  const lines = model.nets
    .filter((n) => !isRail(n) && !n.unconnected)
    .flatMap((n, k) =>
      n.nodes.slice(1).map((to, j) => {
        const from = n.nodes[j]!;
        const [a, z] = [at.get(from.ref)!, at.get(to.ref)!];
        const [y1, y2] = [rowY(from.ref, from.pin), rowY(to.ref, to.pin)];
        if (a.x === z.x) {
          const out = a.x + BOX.w + 4 + ((k + j) % 4) * 5;
          return `<path d="M${a.x + BOX.w} ${y1} H${out} V${y2} H${z.x + BOX.w + 1}" marker-end="url(#wf-head)"/>`;
        }
        const [x1, x2] = z.x < a.x ? [a.x, z.x + BOX.w + 1] : [a.x + BOX.w, z.x - 1];
        const mid = (x1 + x2) / 2;
        return `<path d="M${x1} ${y1} H${mid} V${y2} H${x2}" marker-end="url(#wf-head)"/>`;
      }),
    );

  const order = (n: Net) => (n.unconnected ? 2 : isRail(n) ? 0 : 1);
  const chips = [...model.nets]
    .sort((a, b) => order(a) - order(b))
    .map((n) => `<span class="wf-chip${isRail(n) ? " wf-rail" : n.unconnected ? " wf-open" : ""}" id="${netId(n.name)}">${esc(n.name)}<small>${n.nodes.length}</small></span>`)
    .join("");

  const pinRow = (p: Part, pin: Pin) => {
    const cls = pin.type === "no_connect" ? "wf-nc wf-by" : pin.net?.startsWith("unconnected-(") ? "wf-nc" : "";
    const net = pin.type === "no_connect" ? "NC (by design)" : !pin.net || pin.net.startsWith("unconnected-(") ? "not connected" : pin.net;
    return `<li class="wf-pin ${cls}" id="n-${slug(p.ref)}--${slug(pin.num)}"><span>${esc(pin.num)} ${esc(pin.name ?? "")}</span><i>${esc(typeWords(pin.type))} · ${esc(net)}</i></li>`;
  };
  const box = (p: Part) => {
    const pos = at.get(p.ref)!;
    return `<div class="wf-part" id="n-${slug(p.ref)}" style="top:${pos.y}px;height:${boxHeight(p)}px"><header><b>${esc(p.ref)} ${esc(p.value)}</b><small title="${esc(p.footprint)}">${esc(p.footprint)}</small></header><ul>${p.pins.map((pin) => pinRow(p, pin)).join("")}</ul></div>`;
  };
  const lane = (l: string, i: number) =>
    `<section class="wf-lane" id="${laneId(l)}" style="left:${i * LANE_W}px"><h3>${esc(l === "/" ? "root" : l.replace(/^\/|\/$/g, ""))}</h3>\n${model.parts.filter((p) => p.sheet === l).map(box).join("\n")}\n</section>`;
  return `${CIRCUIT_STYLE}
<h2>${esc(title)}</h2>
<p class="subtitle">${opts.subtitle ?? "Comment on a part, pin or net to question it; draw an arrow from one pin to another, or from a pin to a net chip, to propose a connection."}</p>
${opts.header ?? ""}<div class="recommend"><b>${opts.lead ?? "What I would fix before ordering:"}</b> ${why}</div>
<div class="wf-chips">${chips}</div>
<div class="wf-er" style="width:${lanes.length * LANE_W}px;height:${height}px">
${lanes.map(lane).join("\n")}
<svg class="wf-rels" width="100%" height="100%"><defs><marker id="wf-head" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L8,4L0,8z" fill="#4a6fa5" stroke="none"/></marker></defs>${lines.join("")}</svg>
</div>`;
}

export type Finding = {
  k: number;
  title: string;
  /** What it rests on: `U1.3 (EN)` or a net name, with its map id. */
  rests: { label: string; id: string }[];
  evidence: { tag: "ERC" | "Netlist" | "Datasheet" | "Judgement"; detail: string };
  change: string;
  risk: { spin: string; bodge: string; bom: string; confidence: string };
  rec: "do" | "change" | "drop";
};

export const option = (value: string, letter: string, title: string, body: string, rec: boolean) =>
  `<div class="option" data-choice="${value}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ' <span class="recommended" data-confidence="medium">Recommended</span>' : ""}</h3><p>${body}</p></div></div>`;

const findingCard = (f: Finding) => `
<section class="wf-card" id="f${f.k}">
  <h3 class="wf-title">f${f.k}. ${esc(f.title)}</h3>
  <p><b>Rests on:</b></p>
  <ul>${f.rests.map((r) => `<li><code>${esc(r.label)}</code> (map: <code>${esc(r.id)}</code>)</li>`).join("")}</ul>
  <p><b>Evidence:</b> <span class="wf-tag">${f.evidence.tag}</span> ${esc(f.evidence.detail)}</p>
  <p><b>Change:</b> ${esc(f.change)}</p>
  <table class="wf-risk">
    <tr><th>Spin</th><td>${esc(f.risk.spin)}</td></tr>
    <tr><th>Bodge</th><td>${esc(f.risk.bodge)}</td></tr>
    <tr><th>BOM</th><td>${esc(f.risk.bom)}</td></tr>
    <tr><th>Confidence</th><td>${esc(f.risk.confidence)}</td></tr>
  </table>
  <div class="options">
    ${option(`f${f.k}-do`, "D", "Do", "Record it as a change to make in KiCad.", f.rec === "do")}
    ${option(`f${f.k}-change`, "C", "Change", "Say how in the note.", f.rec === "change")}
    ${option(`f${f.k}-drop`, "X", "Drop", "Leave the design as it is.", f.rec === "drop")}
  </div>
  <label class="wf-note">Note<textarea name="f${f.k}-note" rows="1"></textarea></label>
</section>`;

/** Step 3, `circuit-<slug>-findings.html`: one card per finding, with its pins and nets, evidence and risk. */
export const findingsScreen = (why: string, findings: Finding[]) => `${CIRCUIT_STYLE}
<h2>Findings before ordering</h2>
<p class="subtitle">Pick per card. A card with no pick takes the recommended one. No design file changes: the agreed changes go in the record.</p>
<div class="recommend"><b>My recommendation:</b> ${why}</div>
${findings.map(findingCard).join("\n")}`;

export const MAP_WHY =
  "tie <code>U1.3 (EN)</code> to <code>+5V</code>: a floating enable pin can keep the regulator off, and then nothing on <code>+3V3</code> runs. Then give <code>SDA</code> and <code>SCL</code> pull-ups: an I²C bus with none never leaves low. And <code>U2.1 (VDD)</code> has no capacitor of its own.";

export const FINDINGS: Finding[] = [
  {
    k: 1,
    title: "U1's EN pin is not connected, so the regulator may never turn on",
    rests: [
      { label: "U1.3 (EN)", id: "n-u1--3" },
      { label: "unconnected-(U1-EN-Pad3)", id: "net-unconnected-u1-en-pad3" },
      { label: "+5V", id: "net-plus-5v" },
    ],
    evidence: { tag: "ERC", detail: "pin_not_connected on U1 pin 3 [EN, Input]; the netlist agrees: its net has one node." },
    change: "Tie U1.3 (EN) to +5V, or through 100k for a soft enable.",
    risk: {
      spin: "A board ordered as is may come up dead: with EN floating the LDO's output is undefined, so +3V3 may stay off.",
      bodge: "Easy: a wire from U1 pin 3 to pin 1 on a built board.",
      bom: "None for the direct tie; one 100k 0603 for a soft enable.",
      confidence: "High: ERC and the netlist show it. The AP2112 datasheet would give the enable threshold.",
    },
    rec: "do",
  },
  {
    k: 2,
    title: "Two IC power pins on the mcu sheet share one decoupling capacitor",
    rests: [
      { label: "U2.1 (VDD)", id: "n-u2--1" },
      { label: "U3.1 (VDD)", id: "n-u3--1" },
      { label: "C3", id: "n-c3" },
      { label: "+3V3", id: "net-plus-3v3" },
      { label: "GND", id: "net-gnd" },
    ],
    evidence: { tag: "Netlist", detail: "+3V3 on the mcu sheet feeds 2 IC power pins (U2.1, U3.1) and has 1 capacitor to GND (C3). The netlist has no placement, so it cannot say which IC C3 sits at." },
    change: "Add C4, 100nF 0603 (like C3), between +3V3 and GND, placed at U2 pin 1.",
    risk: {
      spin: "A QFN MCU with no local decoupling may reset or misbehave under load; the board still powers up.",
      bodge: "Harder: a 0603 part on top of the supply pins of a QFN.",
      bom: "One 100nF 0603 capacitor added.",
      confidence: "Medium: Netlist evidence; the board layout would show whether a capacitor sits near the pin.",
    },
    rec: "do",
  },
  {
    k: 3,
    title: "SDA and SCL have no pull-ups",
    rests: [
      { label: "U2.3 (SDA)", id: "n-u2--3" },
      { label: "U3.3 (SDA)", id: "n-u3--3" },
      { label: "/mcu/SDA", id: "net-mcu-sda" },
      { label: "/mcu/SCL", id: "net-mcu-scl" },
      { label: "+3V3", id: "net-plus-3v3" },
    ],
    evidence: { tag: "Netlist", detail: "neither /mcu/SDA nor /mcu/SCL has a resistor to a power net; both are open-drain I²C lines." },
    change: "Add R3 and R4, 4.7k 0603, from /mcu/SDA and /mcu/SCL to +3V3.",
    risk: {
      spin: "The I²C bus never leaves low, so U3 cannot be read, unless the MCU enables internal pull-ups in firmware.",
      bodge: "Fine-pitch work: two 0603 resistors soldered across the bus pins and 3V3.",
      bom: "Two 4.7k 0603 resistors added.",
      confidence: "Medium: Netlist evidence; the MCU datasheet would say whether it has internal pull-ups.",
    },
    rec: "do",
  },
];
export const FINDINGS_WHY = "<b>Do</b> f1 first: without it the board may not power up. f3 and f2 are cheap now and fiddly once the board is built.";
