#!/usr/bin/env node
// netlist.mjs: a KiCad netlist (`kicad-cli sch export netlist`, format kicadsexpr) as compact JSON.
//
//   node netlist.mjs <file.net> [--sheet <name>]
//
// The raw netlist is mostly noise for a review (title blocks, tstamps, per-unit pin lists, a copy of
// every library part). This keeps what a reader of the schematic needs: each part with every pin of
// its library part and the net that pin is on, and each net with its nodes. `--sheet power` (or
// `/power/`) keeps only the parts on that sheet and the nets that touch them; nodes on other parts are
// marked `external: true` so the cross-sheet connections stay visible.
//
// Fields this script does not know are ignored, so a newer KiCad still parses. `source`, `date` and
// `Sheetfile` are left out on purpose: they hold machine-specific paths and times. The pin name comes
// from the library part, because `pinfunction` in 10.0.8 is `<name>_<num>` and only a fallback when
// the library part is missing. Plain Node, no dependencies.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * One KiCad s-expression as nested arrays. Quoted strings (with `\"` and `\\` escapes) and bare atoms
 * both become strings; `(a "b" (c))` is `["a", "b", ["c"]]`. Only the first top-level expression is
 * returned, since a netlist has one root. Unbalanced input throws.
 */
export function parseSexpr(text) {
  const n = text.length;
  let i = 0;
  const skip = () => {
    while (i < n && /\s/.test(text[i])) i++;
  };
  const value = () => {
    skip();
    if (i >= n) throw new Error("unexpected end of input");
    const c = text[i];
    if (c === "(") {
      i++;
      const list = [];
      for (;;) {
        skip();
        if (i >= n) throw new Error("unbalanced parentheses: missing )");
        if (text[i] === ")") {
          i++;
          return list;
        }
        list.push(value());
      }
    }
    if (c === ")") throw new Error("unbalanced parentheses: unexpected )");
    if (c === '"') {
      i++;
      let s = "";
      while (i < n && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < n) i++;
        s += text[i++];
      }
      if (i >= n) throw new Error("unterminated string");
      i++;
      return s;
    }
    const start = i;
    while (i < n && !/[\s()"]/.test(text[i])) i++;
    return text.slice(start, i);
  };
  return value();
}

const isList = (x) => Array.isArray(x);
/** Every sub-list of `list` whose head is `key`. */
const kids = (list, key) => (isList(list) ? list.filter((x) => isList(x) && x[0] === key) : []);
const kid = (list, key) => kids(list, key)[0];
/** The first value of the sub-list `key`, or undefined: `(ref "U1")` gives "U1". */
const val = (list, key) => {
  const k = kid(list, key);
  return k && typeof k[1] === "string" ? k[1] : undefined;
};

const collator = new Intl.Collator("en", { numeric: true });
const natural = (a, b) => collator.compare(a, b);

/** `power` and `/power` both mean the sheet `/power/`; `/` is the root. */
function sheetPath(name) {
  let s = name.startsWith("/") ? name : `/${name}`;
  if (!s.endsWith("/")) s += "/";
  return s;
}

/**
 * The netlist text as `{ tool, sheets, parts, nets }`. `opts.sheet` keeps only that sheet's parts
 * and the nets that touch them. Throws when the text is not a kicadsexpr netlist.
 */
export function netlist(text, opts = {}) {
  const root = parseSexpr(text);
  if (!isList(root) || root[0] !== "export") throw new Error("not a kicadsexpr netlist (no (export root)");

  const design = kid(root, "design");
  const libparts = new Map();
  for (const lp of kids(kid(root, "libparts"), "libpart")) {
    const pins = kids(kid(lp, "pins"), "pin").map((p) => ({ num: val(p, "num") ?? "", name: val(p, "name") || null, type: val(p, "type") ?? null }));
    libparts.set(`${val(lp, "lib")}\0${val(lp, "part")}`, pins);
  }

  // ref -> pin number -> net name, and each net's raw nodes.
  const netOf = new Map();
  const rawNets = kids(kid(root, "nets"), "net").map((net) => {
    const name = val(net, "name") ?? "";
    const nodes = kids(net, "node").map((nd) => ({ ref: val(nd, "ref") ?? "", pin: val(nd, "pin") ?? "", pinfunction: val(nd, "pinfunction"), type: val(nd, "pintype") ?? null }));
    for (const nd of nodes) netOf.set(`${nd.ref}\0${nd.pin}`, name);
    return { name, nodes };
  });
  /** `<name>_<num>` without its number; "~" and empty are no name. */
  const fromPinfunction = (nd) => {
    if (!nd.pinfunction) return null;
    const suffix = `_${nd.pin}`;
    const s = nd.pinfunction.endsWith(suffix) ? nd.pinfunction.slice(0, -suffix.length) : nd.pinfunction;
    return s && s !== "~" ? s : null;
  };
  const nodeByPin = new Map(rawNets.flatMap((n) => n.nodes.map((nd) => [`${nd.ref}\0${nd.pin}`, nd])));

  const all = kids(kid(root, "components"), "comp").map((comp) => {
    const ref = val(comp, "ref") ?? "";
    const src = kid(comp, "libsource");
    const lib = val(src, "lib") ?? null;
    const part = val(src, "part") ?? null;
    const datasheet = val(comp, "datasheet");
    let pins = libparts.get(`${lib}\0${part}`);
    if (!pins) {
      // No libpart: the pin numbers come from the component's units, names from `pinfunction`.
      const nums = kids(comp, "units").flatMap((us) => kids(us, "unit").flatMap((u) => kids(kid(u, "pins"), "pin").map((p) => val(p, "num") ?? "")));
      for (const key of nodeByPin.keys()) if (key.startsWith(`${ref}\0`)) nums.push(key.slice(ref.length + 1));
      pins = [...new Set(nums)].sort(natural).map((num) => {
        const nd = nodeByPin.get(`${ref}\0${num}`);
        return { num, name: nd ? fromPinfunction(nd) : null, type: nd?.type ?? null };
      });
    }
    return {
      ref,
      value: val(comp, "value") ?? "",
      footprint: val(comp, "footprint") ?? "",
      lib,
      part,
      description: val(src, "description") ?? "",
      sheet: val(kid(comp, "sheetpath"), "names") ?? "/",
      datasheet: datasheet && datasheet !== "~" ? datasheet : null,
      pins: pins.map((p) => ({ num: p.num, name: p.name, type: p.type, net: netOf.get(`${ref}\0${p.num}`) ?? null })),
    };
  });

  const sheets = kids(design, "sheet")
    .map((s) => val(s, "name"))
    .filter((s) => typeof s === "string");
  for (const p of all) if (!sheets.includes(p.sheet)) sheets.push(p.sheet);

  const want = opts.sheet ? sheetPath(opts.sheet) : null;
  const parts = all.filter((p) => !want || p.sheet === want).sort((a, b) => natural(a.ref, b.ref));
  const kept = new Set(parts.map((p) => p.ref));
  const byRef = new Map(all.map((p) => [p.ref, p]));

  const nets = rawNets
    .filter((n) => !want || n.nodes.some((nd) => kept.has(nd.ref)))
    .map((n) => ({
      name: n.name,
      scope: n.name.startsWith("/") ? "local" : "global",
      unconnected: n.name.startsWith("unconnected-("),
      nodes: n.nodes
        .map((nd) => {
          const pin = byRef.get(nd.ref)?.pins.find((p) => p.num === nd.pin);
          const out = { ref: nd.ref, pin: nd.pin, name: pin ? pin.name : fromPinfunction(nd), type: nd.type ?? pin?.type ?? null };
          if (want && !kept.has(nd.ref)) out.external = true;
          return out;
        })
        .sort((a, b) => natural(a.ref, b.ref) || natural(a.pin, b.pin)),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  return { tool: val(design, "tool") ?? null, sheets, parts, nets };
}

function main(argv) {
  let file;
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--sheet") opts.sheet = argv[++i];
    else if (a === "-h" || a === "--help") {
      process.stdout.write("usage: node netlist.mjs <file.net> [--sheet <name>]\n");
      return 0;
    } else file = a;
  }
  if (!file) {
    process.stderr.write("netlist.mjs: name a .net file (kicad-cli sch export netlist)\n");
    return 1;
  }
  try {
    process.stdout.write(`${JSON.stringify(netlist(readFileSync(file, "utf8"), opts), null, 2)}\n`);
    return 0;
  } catch (e) {
    process.stderr.write(`netlist.mjs: ${e.message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
