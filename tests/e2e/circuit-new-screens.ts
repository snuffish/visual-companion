/**
 * /vc:circuit's create screens on the fixture design (`tests/fixtures/circuit-new`), in the markup its
 * SKILL.md asks for: the brief as form fields, the blocks as boxes `b-<block>` with signals `s<k>` in one
 * SVG layer after them, one part card `p<k>` per block (`_shared/cards.md`), and the map of the agreed
 * design with the folder, files and sha256 from `schematic.mjs validate` in its header. The e2e and the
 * docs screenshots use them.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CIRCUIT_STYLE, esc, mapScreen, type Model, option } from "./circuit-screens.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_NEW = join(HERE, "..", "fixtures", "circuit-new");
export const SCHEMATIC = join(HERE, "..", "..", "src", "plugin", "skills", "circuit", "schematic.mjs");
/** The fixture's own symbol and footprint libraries, as `tests/plugin/schematic.test.ts` passes them. */
export const FIXTURE_ENV = { KICAD_SYMBOL_DIR: join(FIXTURE_NEW, "symbols"), KICAD_FOOTPRINT_DIR: join(FIXTURE_NEW, "footprints") };

type Design = { slug: string; board: string; blocks: { id: string; title: string }[]; parts: { ref: string; block: string }[] };
export const fixtureDesign = (): Design => JSON.parse(readFileSync(join(FIXTURE_NEW, "design.json"), "utf8")) as Design;

const HELPER = join(HERE, "..", "..", "src", "plugin", "skills", "circuit", "netlist.mjs");
const mod = (await import(pathToFileURL(HELPER).href)) as { netlist: (text: string) => Model };
/**
 * The fixture design as the map draws it: parts, pins and nets from the recorded netlist of the board
 * `write` makes from it (`check` proves the two agree), each part in the lane of its block.
 */
export function designModel(): Model {
  const design = fixtureDesign();
  const blockOf = new Map(design.parts.map((p) => [p.ref, p.block]));
  const model = mod.netlist(readFileSync(join(FIXTURE_NEW, "recorded", "board.net"), "utf8"));
  const order = design.parts.map((p) => p.ref);
  return {
    ...model,
    sheets: design.blocks.map((b) => `/${b.id}/`),
    parts: model.parts.map((p) => ({ ...p, sheet: `/${blockOf.get(p.ref)}/` })).sort((a, b) => order.indexOf(a.ref) - order.indexOf(b.ref)),
  };
}

const STYLE = `<style>
  .wf-form{display:grid;grid-template-columns:160px 1fr;gap:8px 12px;align-items:center;max-width:720px}
  .wf-form label{font-size:13px;font-weight:600}
  .wf-form input,.wf-form textarea{width:100%;box-sizing:border-box;font:inherit;font-size:13px}
  .wf-blocks{position:relative;background:#fff;color:#1d1d1f;border:1px solid #dde3ea;border-radius:8px}
  .wf-block{position:absolute;top:20px;width:240px;height:130px;box-sizing:border-box;padding:8px 12px;background:#f7f9fb;border:1px solid #9fb1c7;border-radius:8px}
  .wf-block b{font-size:14px}
  .wf-block p{margin:4px 0;font-size:12px;color:#4a5568}
  .wf-block small{font-family:ui-monospace,monospace;font-size:11px;color:#666}
  .wf-sigs{position:absolute;inset:0;pointer-events:none}
  .wf-sigs path{fill:none;stroke:#4a6fa5;stroke-width:1.6}
  .wf-sigs text{font:11px ui-monospace,monospace;fill:#2d3748}
  .wf-card .options .content p{font-size:12px}
  .wf-write{font-size:13px;margin:0 0 10px}
  .wf-write code{font-size:12px}
</style>`;

/** C1, `circuit-<slug>-brief.html`: form fields only, filled with what the chat already said. */
export const BRIEF: [name: string, label: string, value: string][] = [
  ["purpose", "Purpose", "A sensor node: reads an I²C sensor and blinks an LED"],
  ["power", "Power input", "5 V from a 2-pin header, about 100 mA"],
  ["ic", "Main IC", "Pick for me: a small 3.3 V MCU in QFN-32"],
  ["connectors", "Connectors", "One 2-pin power header"],
  ["interfaces", "Interfaces", "I²C to the sensor, one GPIO for the LED"],
  ["limits", "Size or cost limits", "Hand-solderable 0603 passives"],
  ["slug", "Slug", "sensor-node"],
];
export const briefScreen = (fields = BRIEF) => `${CIRCUIT_STYLE}${STYLE}
<h2>A new board: the brief</h2>
<p class="subtitle">Correct anything that is wrong, then send. Nothing is written until you send the map.</p>
<div class="wf-form">
${fields.map(([name, label, value]) => `  <label for="${name}">${esc(label)}</label><input id="${name}" name="${name}" value="${esc(value)}">`).join("\n")}
</div>`;

/** C2, `circuit-<slug>-blocks.html`: a box per block and the signals between them, drawn after the boxes. */
export const BLOCKS = [
  { id: "power", title: "Power", job: "5 V in, 3.3 V out through an LDO", parts: "J1, U1, C1, C2" },
  { id: "mcu", title: "MCU", job: "Runs on 3.3 V; drives the LED, I²C master", parts: "U2, C3, R1, R2, D1" },
  { id: "sensor", title: "Sensor", job: "I²C sensor on 3.3 V, with the bus pull-ups", parts: "U3, C4, R3, R4" },
];
export const blocksScreen = (why: string) => {
  const x = (i: number) => 20 + i * 320;
  const box = (b: (typeof BLOCKS)[number], i: number) =>
    `<div class="wf-block" id="b-${b.id}" style="left:${x(i)}px"><b>${esc(b.title)}</b><p>${esc(b.job)}</p><small>${esc(b.parts)}</small></div>`;
  return `${CIRCUIT_STYLE}${STYLE}
<h2>Sensor node: the blocks</h2>
<p class="subtitle">Comment on a block to change it; draw an arrow from one block to another to propose a signal.</p>
<div class="recommend"><b>My recommendation:</b> ${why}</div>
<div class="wf-blocks" style="width:${x(BLOCKS.length) - 60}px;height:220px">
${BLOCKS.map(box).join("\n")}
<svg class="wf-sigs" width="100%" height="100%">
  <g id="s1"><path d="M260 70 H340"/><text x="268" y="62">+3V3</text></g>
  <g id="s2"><path d="M580 70 H660"/><text x="604" y="62">I2C</text><text x="588" y="88">SDA, SCL</text></g>
  <g id="s3"><path d="M140 150 V190 H780 V150"/><text x="400" y="205">+3V3, GND</text></g>
</svg>
</div>`;
};
export const BLOCKS_WHY = "keep the LDO in its own <b>Power</b> block so its input and output capacitors sit next to it, and put the I²C pull-ups with the <b>Sensor</b>, the bus's far end.";

/** C3, `circuit-<slug>-parts.html`: one card per block, two or three options, values cited to a datasheet section. */
export type PartCard = { k: number; block: string; title: string; options: { letter: string; title: string; body: string }[]; rec: string };
export const PART_CARDS: PartCard[] = [
  {
    k: 1,
    block: "power",
    title: "Power: the 3.3 V regulator",
    options: [
      { letter: "A", title: "LDO33, SOT-23-5", body: "C1, C2 1 µF 0603 in and out (LDO33 datasheet, Application Information). Footprint <code>Test:SOT-23-5</code>; symbol <code>Test:LDO33</code>. Datasheet https://example.com/ldo33.pdf" },
      { letter: "B", title: "A buck module", body: "Higher efficiency at 100 mA is not needed here. Box symbol: no library symbol. <b>Judgement</b>" },
    ],
    rec: "a",
  },
  {
    k: 2,
    block: "mcu",
    title: "MCU: the controller and its LED",
    options: [
      { letter: "A", title: "MCU, QFN-32, box symbol", body: "C3 100 nF at VDD; R1 10k pull-up on EN; D1 with R2 330 Ω (about 4 mA). Footprint <code>Test:QFN-32</code>; box symbol: the library has none. <b>Judgement</b> for R2" },
      { letter: "B", title: "MCU in TSSOP-20", body: "Easier to solder, two fewer GPIOs. Box symbol." },
    ],
    rec: "a",
  },
  {
    k: 3,
    block: "sensor",
    title: "Sensor: I²C sensor and pull-ups",
    options: [
      { letter: "A", title: "Sensor, SOIC-8", body: "C4 100 nF at VDD; R3, R4 4.7k to +3V3 on SDA and SCL (Sensor datasheet, I²C interface). Footprint <code>Test:SOIC-8</code>; box symbol." },
      { letter: "B", title: "Sensor breakout on a header", body: "No pull-ups needed on the board: the breakout has them. Box symbol." },
    ],
    rec: "a",
  },
];
const partCard = (c: PartCard) => `
<section class="wf-card" id="p${c.k}">
  <h3 class="wf-title">p${c.k}. ${esc(c.title)}</h3>
  <div class="options">
    ${c.options.map((o) => option(`p${c.k}-${o.letter.toLowerCase()}`, o.letter, o.title, o.body, `p${c.k}-${c.rec}` === `p${c.k}-${o.letter.toLowerCase()}`)).join("\n    ")}
  </div>
  <label class="wf-note">Note<textarea name="p${c.k}-note" rows="1"></textarea></label>
</section>`;
export const partsScreen = (why: string, cards = PART_CARDS) => `${CIRCUIT_STYLE}${STYLE}
<h2>Sensor node: the parts</h2>
<p class="subtitle">Pick per block. A card with no pick takes the recommended one.</p>
<div class="recommend"><b>My recommendation:</b> ${why}</div>
${cards.map(partCard).join("\n")}`;
export const PARTS_WHY = "option A on every card: the LDO's capacitors come from its datasheet, and the sensor carries the bus pull-ups.";

/** C4, `circuit-<slug>-map.html`: the agreed design, with what sending it writes in its header. */
export const newMapScreen = (model: Model, write: { folder: string; files: string[]; sha256: string; labelled: string[] }) =>
  mapScreen("Sensor node: the connection map", model, `send this map to write the board. Wires join the parts inside each block, and labels join the blocks${write.labelled.length ? `; ${write.labelled.map((n) => `<code>${esc(n)}</code>`).join(", ")} found no route inside its block and gets labels there too` : ""}.`, {
    lead: "Sending writes the board:",
    subtitle: "Comment on a part, pin or net to change it; draw an arrow from one pin to another, or from a pin to a net chip, to propose a connection. Either gives a new version, and nothing is written.",
    header: `${STYLE}<p class="wf-write" id="write">Folder <code>${esc(write.folder)}</code> · files ${write.files.map((f) => `<code>${esc(f)}</code>`).join(", ")} · design sha256 <code>${esc(write.sha256)}</code></p>`,
  });
