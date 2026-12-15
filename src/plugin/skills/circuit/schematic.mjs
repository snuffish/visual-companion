#!/usr/bin/env node
// Writes a KiCad 10 project from a /vc:circuit design JSON, and checks kicad-cli's netlist of it
// against the design. Style B: wires between the parts of a block, net labels for nets that leave
// it, power symbols for power nets. Every point sits on the 1.27 mm grid; the router works in grid
// units (1 unit = 1.27 mm) and never lets two nets share a cell, so a wire cannot touch another net.
//
//   node schematic.mjs validate <design.json>
//   node schematic.mjs write <design.json> <folder> --design-sha <sha256> [--rewrite]
//   node schematic.mjs check <design.json | <slug>.circuit.json> <board.net>
//
// write prints a JSON summary; check prints each difference. Both exit 1 with one stderr line on
// a refusal or a difference, and write writes nothing when it refuses.

import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { netlist as readNetlist, parseSexpr } from "./netlist.mjs";

const G = 1.27; // mm per grid unit
const FILE_VERSION = "20251024";
const STUB = 2; // grid units: 2.54 mm
const ROUTE_MARGIN = 20; // grid units of free space beside a block's column, for wires and labels
const PART_GAP = 8; // grid units between stacked parts

export class DesignError extends Error {}
const fail = (msg) => {
  throw new DesignError(msg);
};

// ---------------------------------------------------------------- S-expression text, by offsets

/** Index of the `)` that closes the `(` at `open`; strings may hold parentheses. */
function closeOf(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  throw new Error("unbalanced parentheses");
}

/** The child lists of the list `text` (which starts with `(`), as their own texts. */
function childLists(text) {
  const out = [];
  const end = closeOf(text, 0);
  for (let i = 1; i < end; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < end && text[i] !== '"'; i++) if (text[i] === "\\") i++;
    } else if (c === "(") {
      const j = closeOf(text, i);
      out.push(text.slice(i, j + 1));
      i = j;
    }
  }
  return out;
}

const HEAD = /^\(\s*([\w-]+)(?:\s+"((?:[^"\\]|\\.)*)")?/;
const headOf = (text) => {
  const m = HEAD.exec(text);
  return { kw: m?.[1] ?? "", name: m?.[2] ?? null };
};

/** Grid units a 1.27 mm text of `n` characters spans: KiCad's font averages about 0.8 of its size. */
const textUnits = (n) => Math.ceil(n * 0.8);

/** A KiCad string: `\` and `"` escaped. */
export const q = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

// ---------------------------------------------------------------- libraries

const NAME_RE = /^[A-Za-z0-9_.+-]+$/;
const libCache = new Map();

function symbolDir() {
  return process.env.KICAD_SYMBOL_DIR || "/usr/share/kicad/symbols";
}

function footprintDir() {
  return process.env.KICAD_FOOTPRINT_DIR || "/usr/share/kicad/footprints";
}

/** name -> symbol text, for one `.kicad_sym` under the symbol dir. */
function library(lib) {
  if (!NAME_RE.test(lib)) fail(`library name "${lib}" has characters a library name cannot have`);
  const dir = resolve(symbolDir());
  const file = resolve(dir, `${lib}.kicad_sym`);
  if (dirname(file) !== dir) fail(`library "${lib}" is outside the symbol folder`);
  if (libCache.has(file)) return libCache.get(file);
  if (!existsSync(file)) fail(`no library ${lib} in ${dir} (install kicad-library, or set KICAD_SYMBOL_DIR)`);
  const text = readFileSync(file, "utf8");
  const start = text.indexOf("(");
  const index = new Map();
  for (const t of childLists(text.slice(start))) {
    const h = headOf(t);
    if (h.kw === "symbol" && h.name !== null) index.set(h.name, t);
  }
  libCache.set(file, index);
  return index;
}

/** A library symbol with its `extends` chain folded in: the child's properties win, units renamed. */
export function flatten(index, name, seen = []) {
  if (seen.includes(name)) fail(`symbol ${name} extends itself (${[...seen, name].join(" -> ")})`);
  const text = index.get(name);
  if (!text) fail(`no symbol ${name}`);
  const kids = childLists(text);
  const ext = kids.find((k) => headOf(k).kw === "extends");
  if (!ext) return text;
  const parentName = headOf(ext).name;
  const parent = flatten(index, parentName, [...seen, name]);
  const childProps = new Map(kids.filter((k) => headOf(k).kw === "property").map((k) => [headOf(k).name, k]));
  const used = new Set();
  const out = [];
  let lastProp = -1;
  for (const k of childLists(parent)) {
    const h = headOf(k);
    if (h.kw === "property") {
      out.push(childProps.has(h.name) ? (used.add(h.name), childProps.get(h.name)) : k);
      lastProp = out.length - 1;
    } else if (h.kw === "symbol" && h.name?.startsWith(`${parentName}_`)) {
      out.push(k.replace(HEAD, `(symbol ${q(name + h.name.slice(parentName.length))}`));
    } else out.push(k);
  }
  const extra = [...childProps].filter(([n]) => !used.has(n)).map(([, k]) => k);
  out.splice(lastProp + 1, 0, ...extra);
  return `(symbol ${q(name)}\n${out.join("\n")}\n)`;
}

const isList = (x) => Array.isArray(x);
const kidsOf = (l, kw) => l.filter((x) => isList(x) && x[0] === kw);
const kidOf = (l, kw) => l.find((x) => isList(x) && x[0] === kw);

/** Pins, units and the drawing's extent (library units, Y up) of a flattened symbol text. */
export function symbolInfo(text) {
  const tree = parseSexpr(text);
  const name = tree[1];
  const pins = [];
  const units = new Set();
  const xs = [];
  const ys = [];
  const point = (x, y) => {
    xs.push(Number(x));
    ys.push(Number(y));
  };
  for (const unit of kidsOf(tree, "symbol")) {
    const m = /_(\d+)_(\d+)$/.exec(unit[1]);
    const u = m ? Number(m[1]) : 1;
    if (u > 0) units.add(u);
    const walk = (node) => {
      if (!isList(node)) return;
      if (node[0] === "pin") {
        const at = kidOf(node, "at");
        const hidden = node.includes("hide") || kidOf(node, "hide")?.[1] === "yes";
        const pname = kidOf(node, "name")?.[1] ?? "";
        pins.push({
          num: String(kidOf(node, "number")?.[1] ?? ""),
          name: pname === "~" ? "" : pname,
          type: node[1],
          x: Number(at[1]),
          y: Number(at[2]),
          angle: Number(at[3] ?? 0),
          hidden,
          unit: u,
        });
        point(at[1], at[2]);
        return;
      }
      if (node[0] === "property") return;
      if (node[0] === "start" || node[0] === "end" || node[0] === "xy" || node[0] === "mid") point(node[1], node[2]);
      if (node[0] === "circle") {
        const c = kidOf(node, "center");
        const r = Number(kidOf(node, "radius")?.[1] ?? 0);
        if (c) {
          point(Number(c[1]) - r, Number(c[2]) - r);
          point(Number(c[1]) + r, Number(c[2]) + r);
        }
        return;
      }
      for (const k of node) walk(k);
    };
    for (const k of unit.slice(2)) walk(k);
  }
  const props = new Map(kidsOf(tree, "property").map((p) => [p[1], { value: p[2], at: kidOf(p, "at") }]));
  return {
    name,
    pins,
    units: [...units].sort((a, b) => a - b),
    power: Boolean(kidOf(tree, "power")),
    props,
    box: xs.length ? { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) } : { x0: 0, x1: 0, y0: 0, y1: 0 },
  };
}

/** A box symbol with the given pins: left and right rows, top and bottom columns, 2.54 mm apart. */
export function boxSymbol(name, pins) {
  const side = (s) => pins.filter((p) => (p.side ?? "left") === s);
  const [L, R, T, B] = ["left", "right", "top", "bottom"].map(side);
  // Grid units throughout. Top and bottom pin names read vertically inside the box, so each gets a
  // band of its own above and below the rows of left and right pins. Every pin sits on an even unit.
  const even = (n) => n + (n % 2);
  const chars = (ps) => textUnits(Math.max(0, ...ps.map((p) => String(p.name ?? "").length)));
  const rows = Math.max(L.length, R.length, 1);
  const topBand = T.length ? even(chars(T) + 2) : 2;
  let bottomBand = B.length ? even(chars(B) + 2) : 2;
  let halfH = (topBand + bottomBand) / 2 + rows - 1;
  if (halfH % 2) {
    halfH += 1;
    bottomBand += 2;
  }
  const rowTop = halfH - topBand;
  const colX = (n, i) => 2 * i - 2 * Math.floor((n - 1) / 2);
  const colSpan = (n) => (n ? Math.max(Math.abs(colX(n, 0)), Math.abs(colX(n, n - 1))) + 2 : 0);
  const halfW = even(Math.max(Math.ceil((chars(L) + chars(R)) / 2) + 2, colSpan(T.length), colSpan(B.length), 2));
  const mm = (u) => +(u * G).toFixed(4);
  const font = "(effects (font (size 1.27 1.27)))";
  const pin = (p, x, y, a) =>
    `\t\t\t(pin ${p.type ?? "passive"} line (at ${mm(x)} ${mm(y)} ${a}) (length 2.54) (name ${q(p.name ?? "")} ${font}) (number ${q(p.num)} ${font}))`;
  const lines = [];
  L.forEach((p, i) => lines.push(pin(p, -halfW - 2, rowTop - 2 * i, 0)));
  R.forEach((p, i) => lines.push(pin(p, halfW + 2, rowTop - 2 * i, 180)));
  T.forEach((p, i) => lines.push(pin(p, colX(T.length, i), halfH + 2, 270)));
  B.forEach((p, i) => lines.push(pin(p, colX(B.length, i), -halfH - 2, 90)));
  return [
    `(symbol ${q(name)} (pin_names (offset 1.016)) (exclude_from_sim no) (in_bom yes) (on_board yes)`,
    `\t\t(property "Reference" "U" (at 0 ${mm(halfH + 1)} 0) ${font})`,
    `\t\t(property "Value" ${q(name)} (at 0 ${mm(-halfH - 1)} 0) ${font})`,
    `\t\t(property "Footprint" "" (at 0 0 0) (hide yes) ${font})`,
    `\t\t(property "Datasheet" "" (at 0 0 0) (hide yes) ${font})`,
    `\t\t(property "Description" "" (at 0 0 0) (hide yes) ${font})`,
    `\t\t(symbol ${q(`${name}_0_1`)} (rectangle (start ${mm(-halfW)} ${mm(halfH)}) (end ${mm(halfW)} ${mm(-halfH)}) (stroke (width 0.254) (type default)) (fill (type background))))`,
    `\t\t(symbol ${q(`${name}_1_1`)}`,
    ...lines,
    "\t\t)",
    "\t)",
  ].join("\n");
}

// ---------------------------------------------------------------- the design

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const REF_RE = /^[A-Z]{1,3}[0-9]+$/;
const NET_BAD = /[\s/{}[\]~^]/;
const CTRL = /[\u0000-\u001f\u007f]/;
const PIN_TYPES = new Set(["input", "output", "bidirectional", "tri_state", "passive", "free", "unspecified", "power_in", "power_out", "open_collector", "open_emitter", "no_connect"]);

function strings(obj, path = "design") {
  if (typeof obj === "string") {
    if (CTRL.test(obj)) fail(`${path} holds a control character or a line break`);
  } else if (Array.isArray(obj)) obj.forEach((v, i) => strings(v, `${path}[${i}]`));
  else if (obj && typeof obj === "object") for (const [k, v] of Object.entries(obj)) strings(v, `${path}.${k}`);
}

/**
 * Checks the design and resolves every part's symbol: `{design, parts, nets, noConnect, symbols}`,
 * with stacked pins (one position, several numbers) folded into the net of the pin the design names.
 */
export function resolveDesign(design) {
  if (!design || typeof design !== "object") fail("the design is not a JSON object");
  strings(design);
  const slug = design.slug;
  if (typeof slug !== "string" || !SLUG_RE.test(slug) || slug.length > 40) fail(`slug "${slug}" must be lowercase letters, digits and -, at most 40 characters`);
  const blocks = design.blocks ?? [];
  if (!Array.isArray(blocks) || blocks.length === 0) fail("the design names no blocks");
  const blockIds = new Set();
  for (const b of blocks) {
    if (typeof b?.id !== "string" || !SLUG_RE.test(b.id)) fail(`block id "${b?.id}" must be lowercase letters, digits and -`);
    if (blockIds.has(b.id)) fail(`block ${b.id} is named twice`);
    blockIds.add(b.id);
  }
  const parts = new Map();
  const symbols = new Map(); // lib_id -> {text, info, generated}
  for (const p of design.parts ?? []) {
    if (typeof p?.ref !== "string" || !REF_RE.test(p.ref)) fail(`ref "${p?.ref}" must be a letter prefix and a number, like R1 or U12`);
    if (parts.has(p.ref)) fail(`ref ${p.ref} is used twice`);
    if (!blockIds.has(p.block)) fail(`${p.ref} is in block "${p.block}", which the design does not name`);
    if (p.datasheet && !/^https?:\/\/\S+$/.test(p.datasheet)) fail(`${p.ref}'s datasheet must be an http(s) URL`);
    if (p.footprint) {
      const m = /^([A-Za-z0-9_.+-]+):([A-Za-z0-9_.+-]+)$/.exec(p.footprint);
      if (!m) fail(`${p.ref}'s footprint "${p.footprint}" is not <Library>:<Footprint>`);
      const fdir = resolve(footprintDir());
      if (existsSync(fdir)) {
        const f = resolve(fdir, `${m[1]}.pretty`, `${m[2]}.kicad_mod`);
        if (!f.startsWith(fdir + sep) || !existsSync(f)) fail(`${p.ref}'s footprint ${p.footprint} is not in ${fdir}`);
      }
    }
    let libId;
    let generated = false;
    if (p.symbol?.lib) {
      const m = /^([^:]+):(.+)$/.exec(p.symbol.lib);
      if (!m || !NAME_RE.test(m[1]) || !NAME_RE.test(m[2])) fail(`${p.ref}'s symbol "${p.symbol.lib}" is not <Library>:<Symbol>`);
      libId = p.symbol.lib;
      if (!symbols.has(libId)) {
        const text = flatten(library(m[1]), m[2]);
        const info = symbolInfo(text);
        if (info.units.length > 1) fail(`${libId} has ${info.units.length} units; give ${p.ref} a box symbol (symbol.pins) instead`);
        const hiddenPower = info.pins.find((pin) => pin.hidden && pin.type.startsWith("power_"));
        if (hiddenPower) fail(`${libId} has a hidden ${hiddenPower.type} pin ${hiddenPower.num}; give ${p.ref} a box symbol (symbol.pins) instead`);
        symbols.set(libId, { text, info, generated: false });
      }
    } else if (Array.isArray(p.symbol?.pins) && p.symbol.pins.length) {
      generated = true;
      const nums = new Set();
      for (const pin of p.symbol.pins) {
        if (typeof pin?.num !== "string" || !/^[A-Za-z0-9]+$/.test(pin.num)) fail(`${p.ref} has a pin number "${pin?.num}" that is not letters and digits`);
        if (nums.has(pin.num)) fail(`${p.ref} has pin ${pin.num} twice`);
        nums.add(pin.num);
        if (pin.type && !PIN_TYPES.has(pin.type)) fail(`${p.ref} pin ${pin.num} has type "${pin.type}", which KiCad does not know`);
        if (pin.side && !["left", "right", "top", "bottom"].includes(pin.side)) fail(`${p.ref} pin ${pin.num} has side "${pin.side}"`);
      }
      libId = `${slug}:${p.ref}`;
      const text = boxSymbol(p.ref, p.symbol.pins);
      symbols.set(libId, { text, info: symbolInfo(text), generated: true });
    } else fail(`${p.ref} needs a symbol: {lib: "<Library>:<Symbol>"} or {pins: [...]}`);
    parts.set(p.ref, { ...p, libId, generated });
  }
  if (parts.size === 0) fail("the design has no parts");

  const pinsOf = (ref) => symbols.get(parts.get(ref).libId).info.pins;
  const owner = new Map(); // "ref\0pin" -> net name | "NC"
  const nets = [];
  const names = new Set();
  const claim = (ref, pin, who) => {
    const key = `${ref}\0${pin}`;
    if (owner.has(key) && owner.get(key) !== who) fail(`${ref}.${pin} is in ${owner.get(key) === "NC" ? "noConnect" : `net ${owner.get(key)}`} and in ${who === "NC" ? "noConnect" : `net ${who}`}`);
    owner.set(key, who);
  };
  const checkPin = (ref, pin, where) => {
    if (!parts.has(ref)) fail(`${where} names ${ref}, which is not a part`);
    if (!pinsOf(ref).some((p) => p.num === String(pin))) fail(`${where} names ${ref}.${pin}, which ${parts.get(ref).libId} has no pin for`);
  };
  for (const n of design.nets ?? []) {
    if (typeof n?.name !== "string" || !n.name || NET_BAD.test(n.name)) fail(`net name "${n?.name}" must not be empty or hold spaces, /, {, }, [, ], ~ or ^`);
    if (names.has(n.name)) fail(`net ${n.name} is named twice`);
    names.add(n.name);
    if (!Array.isArray(n.nodes) || n.nodes.length === 0) fail(`net ${n.name} has no nodes`);
    for (const nd of n.nodes) {
      checkPin(nd.ref, nd.pin, `net ${n.name}`);
      claim(nd.ref, String(nd.pin), n.name);
    }
    if (n.power) library("power").has(n.name) || fail(`power net ${n.name} has no symbol in power.kicad_sym`);
    nets.push({ name: n.name, power: Boolean(n.power), nodes: n.nodes.map((nd) => ({ ref: nd.ref, pin: String(nd.pin) })) });
  }
  const noConnect = [];
  for (const nd of design.noConnect ?? []) {
    checkPin(nd.ref, nd.pin, "noConnect");
    claim(nd.ref, String(nd.pin), "NC");
    noConnect.push({ ref: nd.ref, pin: String(nd.pin) });
  }

  // Stacked pins share one connection point: every number there joins the named pin's net.
  for (const [ref, part] of parts) {
    const byPoint = new Map();
    for (const pin of pinsOf(ref)) {
      const k = `${pin.x},${pin.y}`;
      byPoint.set(k, [...(byPoint.get(k) ?? []), pin]);
    }
    for (const group of byPoint.values()) {
      if (group.length < 2) continue;
      const whos = [...new Set(group.map((pin) => owner.get(`${ref}\0${pin.num}`)).filter(Boolean))];
      if (whos.length > 1) fail(`${ref} pins ${group.map((x) => x.num).join(", ")} sit on one point but are in ${whos.join(" and ")}`);
      if (whos.length === 0) continue;
      for (const pin of group) {
        const key = `${ref}\0${pin.num}`;
        if (owner.has(key)) continue;
        owner.set(key, whos[0]);
        if (whos[0] === "NC") noConnect.push({ ref, pin: pin.num });
        else nets.find((n) => n.name === whos[0]).nodes.push({ ref, pin: pin.num });
      }
    }
    void part;
  }
  for (const [ref] of parts) {
    for (const pin of pinsOf(ref)) {
      if (owner.has(`${ref}\0${pin.num}`) || pin.type === "no_connect") continue;
      fail(`${ref}.${pin.num}${pin.name ? ` (${pin.name})` : ""} is in no net; put it in a net or in noConnect`);
    }
  }
  return { design, slug, blocks, parts, nets, noConnect, symbols };
}

// ---------------------------------------------------------------- layout and routing

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Sheet direction (Y down) of the stub for a library pin angle. */
function stubDir(angle) {
  const a = ((Math.round(angle) % 360) + 360) % 360;
  if (a === 0) return [-1, 0];
  if (a === 180) return [1, 0];
  if (a === 90) return [0, 1];
  if (a === 270) return [0, -1];
  fail(`pin angle ${angle} is not a multiple of 90`);
}

const toUnits = (mm, what) => {
  const u = mm / G;
  if (Math.abs(u - Math.round(u)) > 1e-6) fail(`${what} at ${mm} mm is off the 1.27 mm grid`);
  return Math.round(u);
};

/** Places parts, routes block nets and returns everything the sheet draws, in grid units. */
export function layout(r) {
  const placed = new Map(); // ref -> {ox, oy, pins: [{num, x, y, dx, dy, net}]}
  const blocks = [];
  let x = 6;
  const top = 26;
  for (const b of r.blocks) {
    const members = [...r.parts.values()].filter((p) => p.block === b.id);
    const boxes = members.map((p) => {
      const { box } = r.symbols.get(p.libId).info;
      return { p, x0: Math.floor(box.x0 / G), x1: Math.ceil(box.x1 / G), y0: Math.floor(box.y0 / G), y1: Math.ceil(box.y1 / G) };
    });
    const colW = Math.max(8, ...boxes.map((b2) => b2.x1 - b2.x0));
    const width = colW + 2 * ROUTE_MARGIN;
    const center = x + ROUTE_MARGIN + Math.ceil(colW / 2);
    let y = top + 6;
    for (const bx of boxes) {
      let ox = center - Math.round((bx.x0 + bx.x1) / 2);
      ox += ox % 2;
      let oy = y + bx.y1 + STUB + 2;
      oy += oy % 2;
      placed.set(bx.p.ref, { ox, oy, box: { x0: ox + bx.x0, x1: ox + bx.x1, y0: oy - bx.y1, y1: oy - bx.y0 } });
      y = oy - bx.y0 + STUB + PART_GAP;
    }
    blocks.push({ id: b.id, title: b.title ?? b.id, x0: x, y0: top, x1: x + width, y1: Math.max(y, top + 20) });
    x += width + 8;
  }

  const netOfPin = new Map();
  for (const n of r.nets) for (const nd of n.nodes) netOfPin.set(`${nd.ref}\0${nd.pin}`, n.name);
  const nc = new Set(r.noConnect.map((nd) => `${nd.ref}\0${nd.pin}`));

  // Connection points: one per pin position of a part (stacked pins share it).
  const points = []; // {ref, nums, x, y, dx, dy, net, nc}
  for (const [ref, pl] of placed) {
    const seen = new Map();
    for (const pin of r.symbols.get(r.parts.get(ref).libId).info.pins) {
      const px = pl.ox + toUnits(pin.x, `${ref}.${pin.num}`);
      const py = pl.oy - toUnits(pin.y, `${ref}.${pin.num}`);
      const k = `${px},${py}`;
      if (seen.has(k)) {
        seen.get(k).nums.push(pin.num);
        continue;
      }
      const [dx, dy] = stubDir(pin.angle);
      const pt = { ref, nums: [pin.num], x: px, y: py, dx, dy, net: netOfPin.get(`${ref}\0${pin.num}`) ?? null, nc: nc.has(`${ref}\0${pin.num}`) };
      seen.set(k, pt);
      points.push(pt);
    }
  }

  // The grid: blocked cells (part drawings) and cells owned by a net.
  const owner = new Map();
  const blocked = new Set();
  const key = (cx, cy) => `${cx},${cy}`;
  for (const pl of placed.values()) for (let cx = pl.box.x0; cx <= pl.box.x1; cx++) for (let cy = pl.box.y0; cy <= pl.box.y1; cy++) blocked.add(key(cx, cy));
  const own = (cx, cy, net) => owner.set(key(cx, cy), net);
  for (const pt of points) {
    const net = pt.net ?? `#pin:${pt.ref}:${pt.nums[0]}`;
    own(pt.x, pt.y, net);
    if (pt.net) for (let s = 1; s <= STUB; s++) own(pt.x + s * pt.dx, pt.y + s * pt.dy, net);
  }

  const blockOf = (ref) => blocks.find((b) => b.id === r.parts.get(ref).block);
  const routed = [];
  const labelled = [];
  const wires = []; // [x1, y1, x2, y2]
  const junctions = [];
  const labels = []; // {name, x, y, rot, just}
  const powers = []; // {lib, value, x, y, rot, text: [x, y, justify]}
  const flags = [];
  const noConnects = [];
  const texts = new Set(); // cells under text or a power symbol's drawing

  for (const pt of points) {
    if (pt.nc) noConnects.push([pt.x, pt.y]);
    else if (pt.net) wires.push([pt.x, pt.y, pt.x + STUB * pt.dx, pt.y + STUB * pt.dy, pt.net]);
  }

  /** Marks cells as drawn on: no wire runs through them and no text is put on them. */
  const reserve = (cells) => {
    for (const [cx, cy] of cells) {
      blocked.add(key(cx, cy));
      texts.add(key(cx, cy));
    }
  };
  const run = (x0, y0, d, n) => Array.from({ length: n + 1 }, (_, i) => [x0 + d[0] * i, y0 + d[1] * i]);

  const powerInfo = new Map();
  const powerSym = (name) => {
    if (!powerInfo.has(name)) powerInfo.set(name, symbolInfo(flatten(library("power"), name)));
    return powerInfo.get(name);
  };
  /** A power symbol whose pin is at (x, y), turned so its drawing points along `want`. */
  const powerAt = (lib, x, y, want) => {
    const info = powerSym(lib);
    const [sx, sy] = stubDir(info.pins[0]?.angle ?? 90);
    let b = [-sx, -sy];
    let rot = 0;
    while (b[0] !== want[0] || b[1] !== want[1]) {
      b = [b[1], -b[0]]; // 90 degrees counterclockwise on the sheet (Y down)
      rot += 90;
    }
    const ext = Math.ceil(Math.max(...[info.box.x0, info.box.x1, info.box.y0, info.box.y1].map(Math.abs)) / G - 1e-9);
    const side = [-want[1], want[0]];
    const cells = [];
    for (let k = 1; k <= ext; k++) for (let s = -1; s <= 1; s++) cells.push([x + want[0] * k + side[0] * s, y + want[1] * k + side[1] * s]);
    const w = textUnits(lib.length);
    let text;
    if (want[0] === 0) {
      text = [x, y + want[1] * (ext + 2), null];
      const half = Math.ceil(w / 2);
      cells.push(...run(x - half, text[1], [1, 0], 2 * half));
    } else {
      text = [x + want[0] * (ext + 1), y, want[0] > 0 ? "left" : "right"];
      cells.push(...run(text[0], y, want, w));
    }
    reserve(cells);
    return { lib, value: lib, x, y, rot, text };
  };
  /** A net label at a stub end, reading away from the part. */
  const labelAt = (name, x, y, d) => {
    const rot = d[0] < 0 ? 180 : d[1] > 0 ? 270 : d[1] < 0 ? 90 : 0;
    // KiCad draws a label's text above its line, or left of it when the label is vertical.
    const n = textUnits(name.length) + 1;
    const above = d[1] === 0 ? [0, -1] : [-1, 0];
    reserve([...run(x + d[0], y + d[1], d, n), ...run(x + d[0] + above[0], y + d[1] + above[1], d, n)]);
    labels.push({ name, x, y, rot, just: rot === 180 || rot === 270 ? "right" : "left" });
  };

  const ends = (n) => points.filter((pt) => pt.net === n.name).map((pt) => ({ pt, x: pt.x + STUB * pt.dx, y: pt.y + STUB * pt.dy }));
  const inBlock = (e) => e.length >= 2 && new Set(e.map((t) => r.parts.get(t.pt.ref).block)).size === 1;

  // Power symbols and the labels of nets that leave their block go down first, so routes avoid them.
  for (const n of r.nets) {
    const e = ends(n);
    if (n.power) for (const t of e) powers.push(powerAt(n.name, t.x, t.y, [t.pt.dx, t.pt.dy]));
    else if (!inBlock(e)) for (const t of e) labelAt(n.name, t.x, t.y, [t.pt.dx, t.pt.dy]);
  }

  const candidates = r.nets
    .filter((n) => !n.power)
    .map((n) => ({ n, e: ends(n) }))
    .filter(({ e }) => inBlock(e))
    .sort((a, b) => a.e.length - b.e.length || (a.n.name < b.n.name ? -1 : 1));

  for (const { n, e } of candidates) {
    const area = blockOf(e[0].pt.ref);
    const tree = new Set([key(e[0].x, e[0].y)]);
    // A free cell: in the block, off every part drawing and text, and owned by no net, or already on
    // this net's routed tree. Pins and stubs of this net are not free: a wire never runs along them.
    const free = (cx, cy) => cx > area.x0 && cx < area.x1 && cy > area.y0 && cy < area.y1 && !blocked.has(key(cx, cy)) && (!owner.has(key(cx, cy)) || tree.has(key(cx, cy)));
    const edges = [];
    const taken = [];
    let ok = true;
    const rest = e.slice(1);
    while (rest.length) {
      rest.sort((a, b) => dist(a, tree) - dist(b, tree));
      const target = rest.shift();
      const path = shortest(tree, target, free);
      if (!path) {
        ok = false;
        break;
      }
      for (let i = 0; i < path.length; i++) {
        const [cx, cy] = path[i];
        if (!owner.has(key(cx, cy))) {
          owner.set(key(cx, cy), n.name);
          taken.push(key(cx, cy));
        }
        tree.add(key(cx, cy));
        if (i > 0) edges.push([path[i - 1], path[i]]);
      }
    }
    if (!ok) {
      for (const k of taken) owner.delete(k);
      labelled.push(n.name);
      for (const t of e) labelAt(n.name, t.x, t.y, [t.pt.dx, t.pt.dy]);
      continue;
    }
    routed.push(n.name);
    const terminals = new Set(e.map((t) => key(t.x, t.y)));
    const segs = segments(edges, terminals);
    wires.push(...segs.wires.map((w) => [...w, n.name]));
    junctions.push(...segs.junctions);
    nameOnWire(n.name, segs.wires, e[0]);
  }

  /** The routed net's name as a label on its longest wire with room above (or left of) it. */
  function nameOnWire(name, ws, first) {
    const w = textUnits(name.length) + 1;
    const clear = (cells) => cells.every(([cx, cy]) => !blocked.has(key(cx, cy)) && !owner.has(key(cx, cy)));
    const byLength = [...ws].sort((a, b) => Math.abs(b[2] - b[0]) + Math.abs(b[3] - b[1]) - (Math.abs(a[2] - a[0]) + Math.abs(a[3] - a[1])));
    for (const [x1, y1, x2, y2] of byLength) {
      if (y1 === y2) {
        const x = Math.min(x1, x2);
        const cells = run(x, y1 - 1, [1, 0], w);
        if (!clear(cells)) continue;
        reserve(cells);
        labels.push({ name, x, y: y1, rot: 0, just: "left" });
        return;
      }
      const y = Math.max(y1, y2);
      const cells = run(x1 - 1, y, [0, -1], w);
      if (!clear(cells)) continue;
      reserve(cells);
      labels.push({ name, x: x1, y, rot: 90, just: "left" });
      return;
    }
    labels.push({ name, x: first.x, y: first.y, rot: 0, just: "left" });
  }

  // PWR_FLAG on each power net no power_out pin drives: its power symbol and a flag, joined by a
  // short wire, in a row above the blocks.
  let fx = 8;
  for (const n of r.nets.filter((n2) => n2.power)) {
    const driven = n.nodes.some((nd) => r.symbols.get(r.parts.get(nd.ref).libId).info.pins.find((p) => p.num === nd.pin)?.type === "power_out");
    if (driven) continue;
    const [sx, sy] = stubDir(powerSym(n.name).pins[0]?.angle ?? 90);
    const b = sx === 0 ? [0, -sy] : [0, -1];
    const a = [fx, 12 + 2 * b[1]];
    const f = [fx, 12 - 2 * b[1]];
    powers.push(powerAt(n.name, a[0], a[1], b));
    flags.push(powerAt("PWR_FLAG", f[0], f[1], [-b[0], -b[1]]));
    wires.push([...a, ...f, n.name]);
    fx += 2 * textUnits(Math.max(n.name.length, 8)) + 4;
  }

  // Reference and value of each part: the first free spot right of it, then above, left, below.
  const textFree = (x, y, w) => {
    for (let i = 0; i <= w; i++) {
      if (blocked.has(key(x + i, y)) || owner.has(key(x + i, y))) return false;
      if (texts.has(key(x + i, y - 1)) || texts.has(key(x + i, y + 1))) return false;
    }
    return true;
  };
  const partText = new Map();
  for (const [ref, pl] of [...placed].sort(([a2], [b2]) => (a2 < b2 ? -1 : 1))) {
    const { x0, x1, y0, y1 } = pl.box;
    const mid = Math.round((y0 + y1) / 2);
    const p = r.parts.get(ref);
    // Reference and value together, the value two rows under the reference, where both fit.
    const wr = textUnits(ref.length);
    const wv = textUnits(String(p.value ?? "").length);
    const sides = [];
    for (let y = mid - 1; y >= y0 - 1; y--) sides.push([x1 + 2, y]);
    for (let y = mid; y <= y1 - 1; y++) sides.push([x1 + 2, y]);
    for (let y = mid - 1; y >= y0 - 1; y--) sides.push([x0 - 2 - Math.max(wr, wv), y]);
    const pair = sides.find(([x, y]) => textFree(x, y, wr) && textFree(x, y + 2, wv));
    if (pair) {
      reserve(run(pair[0], pair[1], [1, 0], wr));
      reserve(run(pair[0], pair[1] + 2, [1, 0], wv));
      partText.set(ref, { ref: pair, value: [pair[0], pair[1] + 2] });
      continue;
    }
    const place = (s, down) => {
      const w = textUnits(String(s).length);
      const rowsFrom = (start, step) => {
        const out = [];
        for (let y = start; y >= y0 - 1 && y <= y1 + 1; y += step) out.push(y);
        return out;
      };
      const right = down ? [...rowsFrom(mid + 1, 1), ...rowsFrom(mid, -1)] : [...rowsFrom(mid - 1, -1), ...rowsFrom(mid, 1)];
      const cands = [
        ...right.map((y) => [x1 + 2, y]),
        ...(down ? [] : Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y0 - 2])),
        ...right.map((y) => [x0 - 2 - w, y]),
        ...Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y1 + 2]),
        ...(down ? Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y0 - 2]) : []),
      ];
      const spot = cands.find(([x, y]) => textFree(x, y, w)) ?? cands[0];
      reserve(run(spot[0], spot[1], [1, 0], w));
      return spot;
    };
    partText.set(ref, { ref: place(ref, false), value: place(p.value ?? "", true) });
  }

  const xMax = Math.max(x, fx) + 4;
  const yMax = Math.max(...blocks.map((b) => b.y1)) + 6;
  return { placed, blocks, pins: points.map((p) => ({ ref: p.ref, nums: p.nums, x: p.x, y: p.y, net: p.net })), wires, junctions, labels, powers, flags, noConnects, routed, labelled, partText, size: [xMax, yMax] };
}

function dist(t, tree) {
  let best = Infinity;
  for (const k of tree) {
    const [x, y] = k.split(",").map(Number);
    best = Math.min(best, Math.abs(x - t.x) + Math.abs(y - t.y));
  }
  return best;
}

/** A min-heap of [cost, item]; ties pop in push order, so routes are the same on every run. */
class Heap {
  #a = [];
  #n = 0;
  get size() {
    return this.#a.length;
  }
  push(cost, item) {
    const a = this.#a;
    a.push([cost, this.#n++, item]);
    for (let i = a.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (less(a[p], a[i])) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.#a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && less(a[l], a[m])) m = l;
        if (r < a.length && less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return [top[0], top[2]];
  }
}
const less = (x, y) => x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]);

/** Fewest steps, then fewest turns, from any tree cell to the target, over free cells. */
function shortest(tree, target, free) {
  const goal = `${target.x},${target.y}`;
  const TURN = 4;
  const best = new Map();
  const prev = new Map();
  const frontier = new Heap();
  for (const k of tree) {
    for (let d = 0; d < 4; d++) {
      const s = `${k},${d}`;
      best.set(s, 0);
      frontier.push(0, s);
    }
  }
  let found = null;
  let guard = 0;
  while (frontier.size && guard++ < 400000) {
    const [cost, s] = frontier.pop();
    if (cost > (best.get(s) ?? Infinity)) continue;
    const [x, y, d] = s.split(",").map(Number);
    if (`${x},${y}` === goal) {
      found = s;
      break;
    }
    for (let nd = 0; nd < 4; nd++) {
      const [dx, dy] = DIRS[nd];
      const nx = x + dx;
      const ny = y + dy;
      if (`${nx},${ny}` !== goal && !free(nx, ny)) continue;
      const c = cost + 1 + (nd === d || tree.has(`${x},${y}`) ? 0 : TURN);
      const ns = `${nx},${ny},${nd}`;
      if (c < (best.get(ns) ?? Infinity)) {
        best.set(ns, c);
        prev.set(ns, s);
        frontier.push(c, ns);
      }
    }
  }
  if (!found) return null;
  const path = [];
  for (let s = found; s; s = prev.get(s)) {
    const [x, y] = s.split(",").map(Number);
    path.unshift([x, y]);
    if (!prev.has(s)) break;
  }
  return path;
}

/** Straight wires between turns, terminals and branch points; a junction where three or more meet. */
function segments(edges, terminals) {
  const adj = new Map();
  const k = (c) => `${c[0]},${c[1]}`;
  const link = (a, b) => {
    if (!adj.has(k(a))) adj.set(k(a), new Set());
    adj.get(k(a)).add(k(b));
  };
  for (const [a, b] of edges) {
    link(a, b);
    link(b, a);
  }
  const P = (s) => s.split(",").map(Number);
  const isNode = (s) => {
    const nb = [...(adj.get(s) ?? [])];
    if (terminals.has(s) || nb.length !== 2) return true;
    const [a, b] = nb.map(P);
    const [x, y] = P(s);
    return !((a[0] === x && b[0] === x) || (a[1] === y && b[1] === y));
  };
  const done = new Set();
  const wires = [];
  for (const s of adj.keys()) {
    if (!isNode(s)) continue;
    for (const nb of adj.get(s)) {
      const e = [s, nb].sort().join("|");
      if (done.has(e)) continue;
      let cur = nb;
      let from = s;
      done.add(e);
      while (!isNode(cur)) {
        const next = [...adj.get(cur)].find((x) => x !== from);
        done.add([cur, next].sort().join("|"));
        from = cur;
        cur = next;
      }
      wires.push([...P(s), ...P(cur)]);
    }
  }
  const junctions = [...adj.entries()].filter(([s, nb]) => nb.size >= 3 && !terminals.has(s)).map(([s]) => P(s));
  for (const [s, nb] of adj) if (nb.size >= 2 && terminals.has(s)) junctions.push(P(s));
  return { wires, junctions };
}

// ---------------------------------------------------------------- writing

const mm = (u) => +(u * G).toFixed(4);
const FONT = "(effects (font (size 1.27 1.27)))";

function uuidOf(slug, what) {
  const h = createHash("sha1").update(`vc-circuit\0${slug}\0${what}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const PAPERS = [
  ["A4", 297, 210],
  ["A3", 420, 297],
  ["A2", 594, 420],
  ["A1", 841, 594],
];

/** The `.kicad_sch` text. */
export function schematicText(r, lay) {
  const id = (what) => uuidOf(r.slug, what);
  const root = id("root");
  const [w, h] = lay.size.map((u) => u * G);
  const paper = PAPERS.find(([, pw, ph]) => w <= pw - 10 && h <= ph - 30);
  if (!paper) fail(`the board needs a sheet over ${Math.ceil(w)} x ${Math.ceil(h)} mm; split it into fewer parts per block`);
  const L = [];
  L.push(`(kicad_sch\n\t(version ${FILE_VERSION})\n\t(generator "vc-circuit")\n\t(generator_version "10.0")\n\t(uuid ${q(root)})\n\t(paper ${q(paper[0])})`);
  L.push(`\t(title_block\n\t\t(title ${q(r.design.board ?? r.slug)})\n\t\t(comment 1 "Written by /vc:circuit")\n\t)`);

  // Library symbols, each under its lib_id, units keep the bare name.
  const usedPower = [...new Set([...lay.powers, ...lay.flags].map((p) => p.lib))].sort();
  const libs = [...new Set([...r.parts.values()].map((p) => p.libId))].sort();
  L.push("\t(lib_symbols");
  const embed = (libId, text) => L.push(`\t\t${text.replace(HEAD, `(symbol ${q(libId)}`)}`);
  for (const libId of libs) embed(libId, r.symbols.get(libId).text);
  for (const name of usedPower) embed(`power:${name}`, flatten(library("power"), name));
  L.push("\t)");

  // Blocks: a dashed area with its title.
  for (const b of lay.blocks) {
    L.push(`\t(rectangle (start ${mm(b.x0)} ${mm(b.y0)}) (end ${mm(b.x1)} ${mm(b.y1)}) (stroke (width 0) (type dash)) (fill (type none)) (uuid ${q(id(`block:${b.id}`))}))`);
    L.push(`\t(text ${q(b.title)} (exclude_from_sim no) (at ${mm(b.x0 + 1)} ${mm(b.y0 - 1)} 0) (effects (font (size 2.54 2.54) (bold yes)) (justify left bottom)) (uuid ${q(id(`title:${b.id}`))}))`);
  }

  for (const [x1, y1, x2, y2] of lay.wires) {
    L.push(`\t(wire (pts (xy ${mm(x1)} ${mm(y1)}) (xy ${mm(x2)} ${mm(y2)})) (stroke (width 0) (type default)) (uuid ${q(id(`wire:${x1},${y1},${x2},${y2}`))}))`);
  }
  for (const [x, y] of lay.junctions) L.push(`\t(junction (at ${mm(x)} ${mm(y)}) (diameter 0) (color 0 0 0 0) (uuid ${q(id(`junction:${x},${y}`))}))`);
  for (const [x, y] of lay.noConnects) L.push(`\t(no_connect (at ${mm(x)} ${mm(y)}) (uuid ${q(id(`nc:${x},${y}`))}))`);
  for (const lb of lay.labels) {
    L.push(`\t(label ${q(lb.name)} (at ${mm(lb.x)} ${mm(lb.y)} ${lb.rot}) (fields_autoplaced yes) (effects (font (size 1.27 1.27)) (justify ${lb.just} bottom)) (uuid ${q(id(`label:${lb.name}:${lb.x},${lb.y}`))}))`);
  }

  const inst = (ref) => `\t\t(instances (project ${q(r.slug)} (path ${q(`/${root}`)} (reference ${q(ref)}) (unit 1))))`;
  const prop = (name, value, x, y, hide, just, angle = 0) =>
    `\t\t(property ${q(name)} ${q(value)} (at ${mm(x)} ${mm(y)} ${angle})${hide ? " (hide yes)" : ""} (effects (font (size 1.27 1.27))${just ? ` (justify ${just})` : ""}))`;

  for (const [ref, pl] of [...lay.placed].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const p = r.parts.get(ref);
    const info = r.symbols.get(p.libId).info;
    const spot = lay.partText.get(ref);
    L.push(`\t(symbol (lib_id ${q(p.libId)}) (at ${mm(pl.ox)} ${mm(pl.oy)} 0) (unit 1) (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no) (uuid ${q(id(`part:${ref}`))})`);
    L.push(prop("Reference", ref, spot.ref[0], spot.ref[1], false, "left"));
    L.push(prop("Value", p.value ?? "", spot.value[0], spot.value[1], false, "left"));
    L.push(prop("Footprint", p.footprint ?? "", pl.ox, pl.oy, true));
    L.push(prop("Datasheet", p.datasheet ?? "", pl.ox, pl.oy, true));
    L.push(prop("Description", p.description ?? "", pl.ox, pl.oy, true));
    for (const num of [...new Set(info.pins.map((pin) => pin.num))]) L.push(`\t\t(pin ${q(num)} (uuid ${q(id(`pin:${ref}:${num}`))}))`);
    L.push(inst(ref));
    L.push("\t)");
  }

  let pwr = 0;
  let flg = 0;
  for (const s of [...lay.powers, ...lay.flags]) {
    const isFlag = s.lib === "PWR_FLAG";
    const ref = isFlag ? `#FLG${String(++flg).padStart(2, "0")}` : `#PWR${String(++pwr).padStart(3, "0")}`;
    const k = `power:${s.lib}:${s.x},${s.y}`;
    L.push(`\t(symbol (lib_id ${q(`power:${s.lib}`)}) (at ${mm(s.x)} ${mm(s.y)} ${s.rot}) (unit 1) (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no) (uuid ${q(id(k))})`);
    L.push(prop("Reference", ref, s.x, s.y, true));
    // A field's angle turns with its symbol: give it the symbol's quarter turn back so it reads level.
    // When symbol and field turns add up to 180 degrees KiCad flips the text to keep it readable,
    // which mirrors its justification, so it is swapped here.
    const flipped = (s.rot + (s.rot % 180)) % 360 === 180;
    const just = flipped && s.text[2] ? { left: "right", right: "left" }[s.text[2]] : s.text[2];
    L.push(prop("Value", s.value, s.text[0], s.text[1], false, just, s.rot % 180));
    L.push(prop("Footprint", "", s.x, s.y, true));
    L.push(prop("Datasheet", "", s.x, s.y, true));
    L.push(`\t\t(pin "1" (uuid ${q(id(`${k}:pin`))}))`);
    L.push(inst(ref));
    L.push("\t)");
  }

  L.push(`\t(sheet_instances (path "/" (page "1")))\n\t(embedded_fonts no)\n)\n`);
  return L.join("\n");
}

function libraryText(r) {
  const gen = [...r.symbols].filter(([, s]) => s.generated).sort(([a], [b]) => (a < b ? -1 : 1));
  return `(kicad_symbol_lib\n\t(version ${FILE_VERSION})\n\t(generator "vc-circuit")\n\t(generator_version "10.0")\n${gen.map(([, s]) => `\t${s.text}`).join("\n")}\n)\n`;
}

/** Every file of the project, by name. */
export function projectFiles(r, designText) {
  const lay = layout(r);
  const files = new Map();
  files.set(`${r.slug}.kicad_sch`, schematicText(r, lay));
  files.set(`${r.slug}.kicad_sym`, libraryText(r));
  // The project's own library tables name every library the board uses, so it opens and passes ERC
  // on a KiCad install whose global tables were never set up. A project entry shadows a global one.
  const symLibs = [...new Set([...r.parts.values()].filter((p) => !p.generated).map((p) => p.libId.split(":")[0]))];
  if (lay.powers.length || lay.flags.length) symLibs.push("power");
  const fpLibs = [...new Set([...r.parts.values()].filter((p) => p.footprint).map((p) => p.footprint.split(":")[0]))].sort();
  const entry = (name, uri) => `\t(lib (name ${q(name)}) (type "KiCad") (uri ${q(uri)}) (options "") (descr ""))`;
  files.set(
    "sym-lib-table",
    `(sym_lib_table\n\t(version 7)\n${[entry(r.slug, `\${KIPRJMOD}/${r.slug}.kicad_sym`), ...[...new Set(symLibs)].sort().map((l) => entry(l, `\${KICAD10_SYMBOL_DIR}/${l}.kicad_sym`))].join("\n")}\n)\n`,
  );
  if (fpLibs.length) files.set("fp-lib-table", `(fp_lib_table\n\t(version 7)\n${fpLibs.map((l) => entry(l, `\${KICAD10_FOOTPRINT_DIR}/${l}.pretty`)).join("\n")}\n)\n`);
  files.set(`${r.slug}.kicad_pro`, `${JSON.stringify({ meta: { filename: `${r.slug}.kicad_pro`, version: 3 } }, null, 2)}\n`);
  const sha = (t) => createHash("sha256").update(t).digest("hex");
  const manifest = {
    note: "Written by /vc:circuit. The design and the sha256 of each file as written; a rewrite needs them unchanged.",
    design: JSON.parse(designText),
    resolved: { nets: r.nets, noConnect: r.noConnect, parts: [...r.parts.keys()] },
    files: Object.fromEntries([...files].map(([n, t]) => [n, sha(t)])),
  };
  files.set(`${r.slug}.circuit.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  return { files, lay };
}

function checkFolder(folder) {
  if (String(folder).split(/[\\/]/).includes("..")) fail(`folder "${folder}" climbs with ..; name a folder inside the repository`);
  const abs = resolve(folder);
  const leaf = basename(abs);
  if (!/^[A-Za-z0-9._-]+$/.test(leaf) || leaf === "." || leaf === "..") fail(`folder name "${leaf}" must be letters, digits, ., _ and -`);
  const parent = dirname(abs);
  if (!existsSync(parent)) fail(`${parent} does not exist`);
  const realParent = realpathSync(parent);
  const cwd = realpathSync(process.cwd());
  let root = cwd;
  while (!existsSync(join(root, ".git")) && dirname(root) !== root) root = dirname(root);
  const bases = existsSync(join(root, ".git")) ? [cwd, root] : [cwd];
  const inside = (base) => realParent === base || realParent.startsWith(base + sep);
  if (!bases.some(inside)) fail(`${abs} is outside ${bases.at(-1)}; write the board inside the repository or the current folder`);
  if (realParent.split(sep).includes(".git")) fail(`${abs} is inside a .git folder`);
  return { abs, leaf, realParent };
}

/** Writes the project into a new folder, or rewrites one whose files still match their manifest. */
export function write(designFile, folder, opts = {}) {
  const designText = readFileSync(designFile, "utf8");
  const sha = createHash("sha256").update(designText).digest("hex");
  if (!opts.designSha) fail("--design-sha is required: the sha256 of the design the map screen showed");
  if (opts.designSha !== sha) fail(`the design's sha256 is ${sha}, not the ${opts.designSha} the map screen showed`);
  let design;
  try {
    design = JSON.parse(designText);
  } catch (e) {
    fail(`the design is not JSON: ${e.message}`);
  }
  const r = resolveDesign(design);
  const { abs, leaf, realParent } = checkFolder(folder);
  const exists = (() => {
    try {
      lstatSync(abs);
      return true;
    } catch {
      return false;
    }
  })();
  const { files, lay } = projectFiles(r, designText);
  if (opts.rewrite) {
    if (!exists) fail(`${abs} does not exist; --rewrite only replaces a board written before`);
    const mf = join(abs, `${r.slug}.circuit.json`);
    if (!existsSync(mf)) fail(`${abs} has no ${r.slug}.circuit.json, so it was not written by /vc:circuit`);
    const old = JSON.parse(readFileSync(mf, "utf8"));
    for (const [name, digest] of Object.entries(old.files ?? {})) {
      const f = join(abs, name);
      const now = existsSync(f) ? createHash("sha256").update(readFileSync(f)).digest("hex") : null;
      if (now !== digest) fail(`${name} changed since /vc:circuit wrote it; it will not be overwritten`);
    }
  } else if (exists) fail(`${abs} already exists; /vc:circuit writes only a new folder`);

  const tmp = join(realParent, `.${leaf}.vc-tmp-${process.pid}`);
  mkdirSync(tmp);
  try {
    for (const [name, text] of files) writeFileSync(join(tmp, name), text);
    if (opts.rewrite) {
      for (const name of files.keys()) renameSync(join(tmp, name), join(abs, name));
      rmSync(tmp, { recursive: true });
    } else {
      if (existsSync(abs)) fail(`${abs} appeared while writing; nothing written`);
      renameSync(tmp, abs);
    }
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  return {
    folder: abs,
    files: [...files.keys()],
    routed: lay.routed,
    labelled: lay.labelled,
    generatedSymbols: [...r.parts.values()].filter((p) => p.generated).map((p) => p.ref),
  };
}

/** Every check `write` makes, and the routing, without writing: what the map screen's header shows. */
export function validate(designFile) {
  const designText = readFileSync(designFile, "utf8");
  let design;
  try {
    design = JSON.parse(designText);
  } catch (e) {
    fail(`the design is not JSON: ${e.message}`);
  }
  const r = resolveDesign(design);
  const { files, lay } = projectFiles(r, designText);
  return {
    sha256: createHash("sha256").update(designText).digest("hex"),
    slug: r.slug,
    files: [...files.keys()],
    parts: r.parts.size,
    nets: r.nets.map((n) => ({ name: n.name, power: n.power, nodes: n.nodes.length })),
    routed: lay.routed,
    labelled: lay.labelled,
    generatedSymbols: [...r.parts.values()].filter((p) => p.generated).map((p) => p.ref),
  };
}

/** Differences between the design (or a written `<slug>.circuit.json`) and kicad-cli's netlist. */
export function check(designOrManifest, netText) {
  let nets;
  let noConnect;
  let refs;
  if (designOrManifest.resolved) ({ nets, noConnect, parts: refs } = designOrManifest.resolved);
  else {
    const r = resolveDesign(designOrManifest);
    ({ nets, noConnect } = r);
    refs = [...r.parts.keys()];
  }
  const got = readNetlist(netText);
  const diffs = [];
  const gotRefs = new Set(got.parts.map((p) => p.ref));
  for (const ref of refs) if (!gotRefs.has(ref)) diffs.push(`part ${ref} is missing from the netlist`);
  for (const ref of gotRefs) if (!refs.includes(ref)) diffs.push(`part ${ref} is in the netlist, not in the design`);
  const nameOf = (n) => (n.name.startsWith("/") ? n.name.slice(1) : n.name);
  const byName = new Map(got.nets.map((n) => [nameOf(n), n]));
  const nodeKey = (nd) => `${nd.ref}.${nd.pin}`;
  const expectedPins = new Set();
  for (const n of nets) {
    const want = new Set(n.nodes.map(nodeKey));
    for (const k of want) expectedPins.add(k);
    const g = byName.get(n.name);
    if (!g) {
      diffs.push(`net ${n.name} is missing from the netlist`);
      continue;
    }
    const have = new Set(g.nodes.map(nodeKey));
    for (const k of want) if (!have.has(k)) diffs.push(`net ${n.name} lacks ${k}`);
    for (const k of have) if (!want.has(k)) diffs.push(`net ${n.name} also has ${k}`);
  }
  const ncPins = new Set(noConnect.map(nodeKey));
  const designNames = new Set(nets.map((n) => n.name));
  for (const g of got.nets) {
    if (designNames.has(nameOf(g))) continue;
    if (g.unconnected && g.nodes.every((nd) => ncPins.has(nodeKey(nd)) || nd.type === "no_connect")) continue;
    diffs.push(`net ${g.name} (${g.nodes.map(nodeKey).join(", ")}) is not in the design`);
  }
  return diffs;
}

// ---------------------------------------------------------------- CLI

function main(argv) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === "write") {
      const pos = [];
      const opts = {};
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "--design-sha") opts.designSha = rest[++i];
        else if (rest[i] === "--rewrite") opts.rewrite = true;
        else pos.push(rest[i]);
      }
      if (pos.length !== 2) fail("usage: write <design.json> <folder> --design-sha <sha256> [--rewrite]");
      const out = write(pos[0], pos[1], opts);
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
      if (out.labelled.length) process.stderr.write(`schematic.mjs: no wire route for ${out.labelled.join(", ")}; those nets are joined by labels\n`);
      return 0;
    }
    if (cmd === "validate") {
      if (rest.length !== 1) fail("usage: validate <design.json>");
      const out = validate(rest[0]);
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
      if (out.labelled.length) process.stderr.write(`schematic.mjs: no wire route for ${out.labelled.join(", ")}; those nets would be joined by labels\n`);
      return 0;
    }
    if (cmd === "check") {
      if (rest.length !== 2) fail("usage: check <design.json | <slug>.circuit.json> <board.net>");
      const diffs = check(JSON.parse(readFileSync(rest[0], "utf8")), readFileSync(rest[1], "utf8"));
      for (const d of diffs) process.stdout.write(`${d}\n`);
      if (diffs.length) {
        process.stderr.write(`schematic.mjs: the netlist differs from the design in ${diffs.length} place(s)\n`);
        return 1;
      }
      process.stdout.write("netlist matches the design\n");
      return 0;
    }
    if (cmd === "-h" || cmd === "--help") {
      process.stdout.write("usage: node schematic.mjs validate <design.json>\n       node schematic.mjs write <design.json> <folder> --design-sha <sha256> [--rewrite]\n       node schematic.mjs check <design.json | <slug>.circuit.json> <board.net>\n");
      return 0;
    }
    fail("name a command: validate, write or check (--help)");
  } catch (e) {
    process.stderr.write(`schematic.mjs: ${e.message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
