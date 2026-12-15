import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** /vc:circuit's writer (`src/plugin/skills/circuit/schematic.mjs`): a design JSON in, a KiCad 10 project out. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const GEN = join(ROOT, "src", "plugin", "skills", "circuit", "schematic.mjs");
const FX = join(ROOT, "tests", "fixtures", "circuit-new");
const SYMBOLS = join(FX, "symbols");
const FOOTPRINTS = join(FX, "footprints");
const EXPECTED = join(FX, "expected");
const SCH = "sensor-node.kicad_sch";

type Design = {
  slug: string;
  board?: string;
  blocks: { id: string; title?: string }[];
  parts: { ref: string; block: string; value?: string; footprint?: string; datasheet?: string; symbol: { lib?: string; pins?: { num: string; name?: string; type?: string; side?: string }[] } }[];
  nets: { name: string; power?: boolean; nodes: { ref: string; pin: string }[] }[];
  noConnect?: { ref: string; pin: string }[];
};
type Resolved = { nets: { name: string; nodes: { ref: string; pin: string }[] }[]; noConnect: { ref: string; pin: string }[]; parts: string[] };
type Wire = [number, number, number, number, string | null];
type Layout = { wires: Wire[]; pins: { ref: string; nums: string[]; x: number; y: number; net: string | null }[]; routed: string[]; labelled: string[] };
// A plain .mjs with no type declarations: loaded by URL so the typecheck does not need one.
const mod = (await import(pathToFileURL(GEN).href)) as {
  check: (d: Design | { resolved: Resolved }, net: string) => string[];
  resolveDesign: (d: Design) => unknown;
  layout: (r: unknown) => Layout;
  flatten: (index: Map<string, string>, name: string) => string;
  symbolInfo: (text: string) => { name: string; pins: { num: string; name: string; type: string; x: number; y: number; angle: number; hidden: boolean }[]; units: number[] };
  boxSymbol: (name: string, pins: { num: string; name?: string; type?: string; side?: string }[]) => string;
};
const { parseSexpr } = (await import(pathToFileURL(join(dirname(GEN), "netlist.mjs")).href)) as { parseSexpr: (t: string) => unknown };

const design = (): Design => JSON.parse(readFileSync(join(FX, "design.json"), "utf8"));
const sha = (t: string | Buffer) => createHash("sha256").update(t).digest("hex");
const FIXTURE_ENV = { KICAD_SYMBOL_DIR: SYMBOLS, KICAD_FOOTPRINT_DIR: FOOTPRINTS };

const kicadCli = spawnSync("kicad-cli", ["version"], { encoding: "utf8" }).status === 0;
const kicadLib = existsSync("/usr/share/kicad/symbols/Device.kicad_sym");
const requireKicad = process.env.VC_REQUIRE_KICAD === "1";

let tmp: string;
const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "vc-schematic-"));
  for (const [k, v] of Object.entries(FIXTURE_ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** A fresh empty folder under the test's temp dir, used as the writer's cwd. */
let n = 0;
const fresh = () => {
  const d = join(tmp, `case-${++n}`);
  mkdirSync(d);
  return d;
};

/** Runs `schematic.mjs write` in `cwd` on a design written there; returns the spawn result. */
const write = (cwd: string, d: Design | string, folder = "out", extra: string[] = [], env: Record<string, string> = FIXTURE_ENV) => {
  const text = typeof d === "string" ? d : JSON.stringify(d, null, 2);
  writeFileSync(join(cwd, "design.json"), text);
  return spawnSync(process.execPath, [GEN, "write", "design.json", folder, "--design-sha", sha(text), ...extra], { cwd, encoding: "utf8", env: { ...process.env, ...env } });
};

/** Cuts the balanced list that starts at the first match of `re` out of `text`. */
const cut = (text: string, re: RegExp) => {
  const start = text.search(re);
  if (start < 0) throw new Error(`no ${re} in text`);
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(0, start) + text.slice(i + 1);
  }
  throw new Error("unbalanced");
};

describe("schematic.mjs", () => {
  it("is dependency-free plain Node: node: imports and its sibling netlist.mjs", () => {
    const src = readFileSync(GEN, "utf8");
    const imports = [...src.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const i of imports) expect(i).toMatch(/^node:|^\.\/netlist\.mjs$/);
  });

  it("writes exactly the golden files, byte for byte, with no machine paths", () => {
    const cwd = fresh();
    const run = write(cwd, readFileSync(join(FX, "design.json"), "utf8"));
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    const out = join(cwd, "out");
    expect(readdirSync(out).sort()).toEqual(readdirSync(EXPECTED).sort());
    for (const f of readdirSync(EXPECTED)) {
      const text = readFileSync(join(out, f), "utf8");
      expect(text, f).toBe(readFileSync(join(EXPECTED, f), "utf8"));
      expect(text, f).not.toMatch(/\/home\/|\/tmp\//);
    }
    expect(JSON.parse(run.stdout)).toMatchObject({ routed: ["EN", "LED_A", "LED_DRV"], labelled: [], generatedSymbols: ["U2", "U3"] });
  });

  it("the recorded netlist was made from the golden schematic", () => {
    expect(readFileSync(join(FX, "recorded", "sch.sha256"), "utf8").trim()).toBe(sha(readFileSync(join(EXPECTED, SCH))));
  });

  it("puts every placed point on the 1.27 mm grid", () => {
    const tree = parseSexpr(readFileSync(join(EXPECTED, SCH), "utf8")) as unknown[];
    const bad: string[] = [];
    const walk = (node: unknown) => {
      if (!Array.isArray(node)) return;
      if ((node[0] === "at" || node[0] === "xy" || node[0] === "start" || node[0] === "end") && node.length >= 3) {
        for (const v of node.slice(1, 3)) {
          const u = Number(v) / 1.27;
          if (Math.abs(u - Math.round(u)) > 1e-6) bad.push(`${node[0]} ${node.slice(1).join(" ")}`);
        }
      }
      for (const k of node) walk(k);
    };
    // Library symbols keep their own drawing coordinates; everything placed on the sheet is checked.
    for (const k of tree.slice(1)) if (!(Array.isArray(k) && k[0] === "lib_symbols")) walk(k);
    expect(bad).toEqual([]);
  });

  it("never lets a wire touch another net's wire or pin", () => {
    const lay = mod.layout(mod.resolveDesign(design()));
    const owner = new Map<string, string>();
    const clash: string[] = [];
    const mark = (x: number, y: number, net: string) => {
      const k = `${x},${y}`;
      const o = owner.get(k);
      if (o !== undefined && o !== net) clash.push(`${k}: ${o} and ${net}`);
      owner.set(k, net);
    };
    for (const p of lay.pins) mark(p.x, p.y, p.net ?? `#${p.ref}.${p.nums[0]}`);
    for (const [x1, y1, x2, y2, net] of lay.wires) {
      expect(x1 === x2 || y1 === y2, `wire ${x1},${y1} ${x2},${y2} is not straight`).toBe(true);
      const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
      for (let i = 0; i <= steps; i++) mark(x1 + Math.sign(x2 - x1) * i, y1 + Math.sign(y2 - y1) * i, net ?? "?");
    }
    expect(clash).toEqual([]);
    expect(lay.routed).toEqual(["EN", "LED_A", "LED_DRV"]);
  });

  it("check passes on the recorded netlist", () => {
    expect(mod.check(design(), readFileSync(join(FX, "recorded", "board.net"), "utf8"))).toEqual([]);
  });

  it("check names each difference", () => {
    const net = readFileSync(join(FX, "recorded", "board.net"), "utf8");
    // Swapped: the design puts R2's pins the other way round.
    const swapped = design();
    for (const nt of swapped.nets) for (const nd of nt.nodes) if (nd.ref === "R2") nd.pin = nd.pin === "1" ? "2" : "1";
    expect(mod.check(swapped, net)).toEqual(expect.arrayContaining(["net LED_DRV lacks R2.2", "net LED_DRV also has R2.1"]));
    // Missing part: R4 is gone from the netlist.
    expect(mod.check(design(), cut(net, /\(comp\s+\(ref "R4"\)/))).toContain("part R4 is missing from the netlist");
    // Extra net: the netlist joins a net the design does not have.
    const resolved = JSON.parse(readFileSync(join(EXPECTED, "sensor-node.circuit.json"), "utf8")).resolved as Resolved;
    const noScl = { ...resolved, nets: resolved.nets.filter((x) => x.name !== "SCL") };
    expect(mod.check({ resolved: noScl }, net)).toEqual(["net /SCL (R4.2, U2.4, U3.4) is not in the design"]);
    // Unconnected pin: R1.2 left out of EN.
    expect(mod.check(design(), net.replace(/\(node\s+\(ref "R1"\)\s+\(pin "2"\)\s+\(pintype "passive"\)\s+\)/, ""))).toEqual(["net EN lacks R1.2"]);
  });

  it("flattens a two-deep extends chain: child properties win, units renamed", () => {
    const text = readFileSync(join(SYMBOLS, "Test.kicad_sym"), "utf8");
    const index = new Map<string, string>();
    for (const m of text.matchAll(/^\t\(symbol "([^"]+)"/gm)) {
      const start = m.index! + 1; // past the tab, at "("
      let depth = 0;
      for (let i = start; i < text.length; i++) {
        if (text[i] === "(") depth++;
        else if (text[i] === ")" && --depth === 0) {
          index.set(m[1]!, text.slice(start, i + 1));
          break;
        }
      }
    }
    const flat = mod.flatten(index, "LDO33");
    expect(flat).not.toContain("(extends");
    expect(flat).toContain('(symbol "LDO33_1_1"');
    expect(flat).toContain('(symbol "LDO33_0_1"');
    expect(flat).not.toContain("LDO_Base_");
    expect(flat).toContain('(property "Value" "LDO33"');
    expect(flat).toContain("two extends deep");
    const info = mod.symbolInfo(flat);
    expect(info.units).toEqual([1]);
    expect(info.pins.filter((p) => p.x === 7.62 && p.y === 2.54).map((p) => p.num)).toEqual(["5", "6"]);
  });

  it("box symbols keep every pin on an even grid row and top names clear of side names", () => {
    const text = mod.boxSymbol("U9", [
      { num: "1", name: "VDD", side: "top" },
      { num: "2", name: "GND", side: "bottom" },
      { num: "3", name: "SDA", side: "left" },
      { num: "4", name: "SCL", side: "right" },
    ]);
    const info = mod.symbolInfo(text);
    for (const p of info.pins) {
      expect(Math.abs(Math.round(p.x / 1.27) % 2), `pin ${p.num} x`).toBe(0);
      expect(Math.abs(Math.round(p.y / 1.27) % 2), `pin ${p.num} y`).toBe(0);
    }
    const top = info.pins.find((p) => p.num === "1")!;
    const left = info.pins.find((p) => p.num === "3")!;
    // The top pin's name reads down from the top edge (top.y - 2.54); the side row sits below it.
    expect(top.y - 2.54 - left.y).toBeGreaterThanOrEqual(3 * 1.27);
  });

  it("joins stacked pins: every number on one point lands in the named pin's net", () => {
    const resolved = JSON.parse(readFileSync(join(EXPECTED, "sensor-node.circuit.json"), "utf8")).resolved as Resolved;
    const plus = resolved.nets.find((x) => x.name === "+3V3")!;
    expect(plus.nodes).toEqual(expect.arrayContaining([{ ref: "U1", pin: "5" }, { ref: "U1", pin: "6" }]));
  });

  it("validate checks the design and names its sha256 and files, writing nothing", () => {
    const cwd = fresh();
    const text = readFileSync(join(FX, "design.json"), "utf8");
    writeFileSync(join(cwd, "design.json"), text);
    const run = spawnSync(process.execPath, [GEN, "validate", "design.json"], { cwd, encoding: "utf8", env: { ...process.env, ...FIXTURE_ENV } });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    const out = JSON.parse(run.stdout) as { sha256: string; files: string[]; routed: string[]; parts: number };
    expect(out.sha256).toBe(sha(text));
    expect([...out.files].sort()).toEqual(readdirSync(EXPECTED).sort());
    expect(out).toMatchObject({ parts: 13, routed: ["EN", "LED_A", "LED_DRV"] });
    expect(readdirSync(cwd)).toEqual(["design.json"]);
    const bad = design();
    bad.parts[0]!.ref = "r1";
    writeFileSync(join(cwd, "design.json"), JSON.stringify(bad));
    const refused = spawnSync(process.execPath, [GEN, "validate", "design.json"], { cwd, encoding: "utf8", env: { ...process.env, ...FIXTURE_ENV } });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/^schematic\.mjs: ref "r1"/);
  });

  const refusals: [string, (d: Design) => void, RegExp][] = [
    ["an unknown symbol", (d) => (d.parts.find((p) => p.ref === "U1")!.symbol = { lib: "Test:Nope" }), /no symbol Nope/],
    ["a multi-unit symbol", (d) => (d.parts.find((p) => p.ref === "J1")!.symbol = { lib: "Test:Dual" }), /has 2 units/],
    ["a hidden power pin", (d) => (d.parts.find((p) => p.ref === "J1")!.symbol = { lib: "Test:HidPwr" }), /hidden power_in pin 2/],
    ["a library path escape", (d) => (d.parts.find((p) => p.ref === "J1")!.symbol = { lib: "../etc:R" }), /is not <Library>:<Symbol>/],
    ["a missing footprint", (d) => (d.parts.find((p) => p.ref === "R1")!.footprint = "Test:R_9999"), /footprint Test:R_9999 is not in/],
    ["a duplicate ref", (d) => (d.parts.find((p) => p.ref === "R2")!.ref = "R1"), /ref R1 is used twice/],
    ["an unknown pin", (d) => (d.nets.find((x) => x.name === "EN")!.nodes[1]!.pin = "9"), /R1\.9, which Test:R has no pin for/],
    ["a pin in two nets", (d) => d.nets.find((x) => x.name === "LED_A")!.nodes.push({ ref: "R1", pin: "2" }), /R1\.2 is in net EN and in net LED_A/],
    ["an unconnected pin", (d) => (d.nets.find((x) => x.name === "GND")!.nodes = d.nets.find((x) => x.name === "GND")!.nodes.filter((nd) => nd.ref !== "D1")), /D1\.1 \(K\) is in no net/],
    ["a bad slug", (d) => (d.slug = "Sensor Node"), /slug "Sensor Node"/],
    ["a bad net name", (d) => (d.nets.find((x) => x.name === "EN")!.name = "E N"), /net name "E N"/],
    ["a control character", (d) => (d.parts[0]!.value = "5V\nin"), /control character/],
    ["a non-http datasheet", (d) => (d.parts.find((p) => p.ref === "U1")!.datasheet = "file:///etc/passwd"), /http\(s\) URL/],
    ["a power net with no power symbol", (d) => (d.nets.find((x) => x.name === "+5V")!.name = "+48V"), /power net \+48V has no symbol/],
  ];

  it.each(refusals)("refuses %s: exit 1, one stderr line, nothing written", (_, mutate, msg) => {
    const cwd = fresh();
    const d = design();
    mutate(d);
    const run = write(cwd, d);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr.trim().split("\n")).toHaveLength(1);
    expect(run.stderr).toMatch(msg);
    expect(readdirSync(cwd)).toEqual(["design.json"]);
  });

  it.each([
    ["an existing folder", (cwd: string) => mkdirSync(join(cwd, "out")), "out", /already exists/],
    ["an existing file", (cwd: string) => writeFileSync(join(cwd, "out"), "x"), "out", /already exists/],
    ["a folder outside cwd", () => {}, "<tmp>/elsewhere", /is outside/],
    ["a .. folder", () => {}, "..", /climbs with \.\./],
    ["a folder that climbs out", () => {}, "../out", /climbs with \.\./],
  ] as const)("refuses %s", (_, setup, name, msg) => {
    const cwd = fresh();
    const folder = name.replace("<tmp>", tmp);
    setup(cwd);
    const before = readdirSync(cwd).sort();
    const run = write(cwd, design(), folder);
    expect(run.status).toBe(1);
    expect(run.stderr.trim().split("\n")).toHaveLength(1);
    expect(run.stderr).toMatch(msg);
    expect(readdirSync(cwd).sort()).toEqual([...before, "design.json"].sort());
    expect(existsSync(join(cwd, "..", "out"))).toBe(false);
    expect(existsSync(join(tmp, "elsewhere"))).toBe(false);
  });

  it("refuses a --design-sha that is not the design's", () => {
    const cwd = fresh();
    writeFileSync(join(cwd, "design.json"), JSON.stringify(design()));
    const run = spawnSync(process.execPath, [GEN, "write", "design.json", "out", "--design-sha", "0".repeat(64)], { cwd, encoding: "utf8", env: { ...process.env, ...FIXTURE_ENV } });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/not the 0{64} the map screen showed/);
    expect(existsSync(join(cwd, "out"))).toBe(false);
  });

  it("--rewrite replaces an untouched board and refuses one changed by hand", () => {
    const cwd = fresh();
    expect(write(cwd, design()).status).toBe(0);
    const changed = design();
    changed.parts.find((p) => p.ref === "R1")!.value = "22k";
    const again = write(cwd, changed, "out", ["--rewrite"]);
    expect(again.stderr).toBe("");
    expect(again.status).toBe(0);
    expect(readFileSync(join(cwd, "out", SCH), "utf8")).toContain('"22k"');
    writeFileSync(join(cwd, "out", SCH), `${readFileSync(join(cwd, "out", SCH), "utf8")}\n`);
    const refused = write(cwd, design(), "out", ["--rewrite"]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/sensor-node\.kicad_sch changed since \/vc:circuit wrote it/);
    expect(readFileSync(join(cwd, "out", SCH), "utf8")).toContain('"22k"');
    expect(readdirSync(cwd).filter((f) => f.includes("vc-tmp"))).toEqual([]);
  });

  /** kicad-cli on a written board: netlist and ERC, with library variables pointed by `env`. */
  const kicad = (dir: string, env: Record<string, string>) => {
    const sch = join(dir, readdirSync(dir).find((f) => f.endsWith(".kicad_sch"))!);
    const opts = { encoding: "utf8" as const, env: { ...process.env, ...env } };
    expect(spawnSync("kicad-cli", ["sch", "export", "netlist", "--output", join(dir, "board.net"), sch], opts).status).toBe(0);
    expect(spawnSync("kicad-cli", ["sch", "erc", "--format", "json", "--severity-all", "--output", join(dir, "erc.json"), sch], opts).status).toBe(0);
    const erc = JSON.parse(readFileSync(join(dir, "erc.json"), "utf8")) as { sheets: { violations: { type: string; description: string }[] }[] };
    return { net: readFileSync(join(dir, "board.net"), "utf8"), violations: erc.sheets.flatMap((s) => s.violations.map((v) => `${v.type}: ${v.description}`)) };
  };

  it.skipIf(!kicadCli && !requireKicad)("(needs kicad-cli) a fresh netlist matches the design and ERC is clean", () => {
    const cwd = fresh();
    expect(write(cwd, design()).status).toBe(0);
    const out = kicad(join(cwd, "out"), { KICAD10_SYMBOL_DIR: SYMBOLS, KICAD10_FOOTPRINT_DIR: FOOTPRINTS });
    expect(mod.check(design(), out.net)).toEqual([]);
    expect(out.violations).toEqual([]);
  });

  it.skipIf(!(kicadCli && kicadLib) && !requireKicad)("(needs kicad-library) real Device, Regulator_Linear and power symbols pass kicad-cli", () => {
    const cwd = fresh();
    const real = readFileSync(join(FX, "design-real.json"), "utf8");
    const run = write(cwd, real, "out", [], { KICAD_SYMBOL_DIR: "", KICAD_FOOTPRINT_DIR: "" });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    const out = kicad(join(cwd, "out"), {});
    const d = JSON.parse(real) as Design;
    expect(mod.check({ resolved: JSON.parse(readFileSync(join(cwd, "out", `${d.slug}.circuit.json`), "utf8")).resolved }, out.net)).toEqual([]);
    expect(out.violations).toEqual([]);
  });
});
