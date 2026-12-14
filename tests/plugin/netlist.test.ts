import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

/** /vc:circuit's helper (`src/plugin/skills/circuit/netlist.mjs`): a KiCad netlist in, compact JSON out. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const NETLIST = join(ROOT, "src", "plugin", "skills", "circuit", "netlist.mjs");
const FIXTURE = join(ROOT, "tests", "fixtures", "netlist", "spike.net");

type Pin = { num: string; name: string | null; type: string | null; net: string | null };
type Part = { ref: string; value: string; footprint: string; lib: string | null; part: string | null; description: string; sheet: string; datasheet: string | null; pins: Pin[] };
type Node = { ref: string; pin: string; name: string | null; type: string | null; external?: boolean };
type Net = { name: string; scope: "local" | "global"; unconnected: boolean; nodes: Node[] };
type Result = { tool: string | null; sheets: string[]; parts: Part[]; nets: Net[] };
// A plain .mjs with no type declarations: loaded by URL so the typecheck does not need one.
const mod = (await import(pathToFileURL(NETLIST).href)) as { parseSexpr: (t: string) => unknown; netlist: (t: string, o?: { sheet?: string }) => Result };
const { parseSexpr, netlist } = mod;

const text = readFileSync(FIXTURE, "utf8");
const net = (r: Result, name: string) => r.nets.find((n) => n.name === name);

/** A minimal netlist with parts on given sheets, for sort and sheet-filter tests. */
const mini = (comps: { ref: string; sheet: string }[], nodes: { net: string; ref: string; pin: string }[]) => {
  const c = comps.map((p) => `(comp (ref "${p.ref}") (value "x") (libsource (lib "L") (part "P")) (sheetpath (names "${p.sheet}") (tstamps "/")))`).join("");
  const byNet = new Map<string, string[]>();
  for (const n of nodes) byNet.set(n.net, [...(byNet.get(n.net) ?? []), `(node (ref "${n.ref}") (pin "${n.pin}") (pintype "passive"))`]);
  const nets = [...byNet].map(([name, ns]) => `(net (code "1") (name "${name}") ${ns.join("")})`).join("");
  const sheets = [...new Set(comps.map((p) => p.sheet))].map((s) => `(sheet (name "${s}"))`).join("");
  return `(export (version "E") (design (tool "T") ${sheets}) (components ${c}) (libparts (libpart (lib "L") (part "P") (pins (pin (num "1") (name "A") (type "passive"))))) (nets ${nets}))`;
};

describe("netlist.mjs", () => {
  it("is dependency-free plain Node: only node: imports", () => {
    const src = readFileSync(NETLIST, "utf8");
    const imports = [...src.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const i of imports) expect(i).toMatch(/^node:/);
  });

  it("fixture has no machine-specific paths", () => {
    expect(text).not.toContain("/home/");
  });

  it("parses R1 with unnamed pins and the datasheet URL", () => {
    const r = netlist(text);
    expect(r.tool).toBe("Eeschema 10.0.8");
    expect(r.sheets).toEqual(["/"]);
    const r1 = r.parts.find((p) => p.ref === "R1")!;
    expect(r1).toMatchObject({ value: "10k", footprint: "Resistor_SMD:R_0603_1608Metric", lib: "Device", part: "R", description: "Resistor", sheet: "/", datasheet: "https://example.invalid/r.pdf" });
    expect(r1.pins).toEqual([
      { num: "1", name: null, type: "passive", net: "/NET_A" },
      { num: "2", name: null, type: "passive", net: "/NET_B" },
    ]);
  });

  it("parses U1 with named pins from the libpart, types and nets, and a null datasheet", () => {
    const u1 = netlist(text).parts.find((p) => p.ref === "U1")!;
    expect(u1.datasheet).toBeNull();
    expect(u1.pins).toEqual([
      { num: "1", name: "VIN", type: "power_in", net: "/NET_A" },
      { num: "2", name: "GND", type: "power_in", net: "GND" },
      { num: "3", name: "EN", type: "input", net: "unconnected-(U1-EN-Pad3)" },
      { num: "4", name: "VOUT", type: "power_out", net: "/VOUT" },
    ]);
  });

  it("leaves out power symbols, source, date and Sheetfile", () => {
    const r = netlist(text);
    expect(r.parts.map((p) => p.ref)).toEqual(["R1", "U1"]);
    const json = JSON.stringify(r);
    expect(json).not.toMatch(/#PWR|spike\.kicad_sch|2026-12-14/);
  });

  it("classifies nets: local, global, unconnected", () => {
    const r = netlist(text);
    expect(r.nets.map((n) => n.name)).toEqual(["/NET_A", "/NET_B", "/VOUT", "GND", "unconnected-(U1-EN-Pad3)"]);
    expect(net(r, "/NET_A")).toEqual({
      name: "/NET_A",
      scope: "local",
      unconnected: false,
      nodes: [
        { ref: "R1", pin: "1", name: null, type: "passive" },
        { ref: "U1", pin: "1", name: "VIN", type: "power_in" },
      ],
    });
    expect(net(r, "GND")).toMatchObject({ scope: "global", unconnected: false });
    expect(net(r, "unconnected-(U1-EN-Pad3)")).toMatchObject({ scope: "global", unconnected: true });
  });

  it("falls back to pinfunction minus its _<num> suffix when the libpart is missing", () => {
    const stripped = text.replace(/\(libparts[\s\S]*?\n\t\t\(libraries\)/, "(libparts)\n\t\t(libraries)");
    const u1 = netlist(stripped).parts.find((p) => p.ref === "U1")!;
    expect(u1.pins.map((p) => [p.num, p.name, p.net])).toEqual([
      ["1", "VIN", "/NET_A"],
      ["2", "GND", "GND"],
      ["3", "EN", "unconnected-(U1-EN-Pad3)"],
      ["4", "VOUT", "/VOUT"],
    ]);
    // R1 has no pinfunction at all: unnamed.
    expect(netlist(stripped).parts.find((p) => p.ref === "R1")!.pins.every((p) => p.name === null)).toBe(true);
  });

  it("sorts parts in natural order and nets by name", () => {
    const t = mini(
      [
        { ref: "R10", sheet: "/" },
        { ref: "R2", sheet: "/" },
        { ref: "C1", sheet: "/" },
      ],
      [
        { net: "b", ref: "R10", pin: "1" },
        { net: "a", ref: "R2", pin: "1" },
      ],
    );
    const r = netlist(t);
    expect(r.parts.map((p) => p.ref)).toEqual(["C1", "R2", "R10"]);
    expect(r.nets.map((n) => n.name)).toEqual(["a", "b"]);
  });

  it("--sheet / keeps everything; a sheet with no parts gives empty parts and nets", () => {
    const all = netlist(text);
    expect(netlist(text, { sheet: "/" })).toEqual(all);
    const none = netlist(text, { sheet: "power" });
    expect(none.parts).toEqual([]);
    expect(none.nets).toEqual([]);
    expect(none.sheets).toEqual(all.sheets);
  });

  it("--sheet keeps that sheet's parts and marks other nodes external; sheets stays complete", () => {
    const t = mini(
      [
        { ref: "R1", sheet: "/" },
        { ref: "R2", sheet: "/power/" },
        { ref: "R3", sheet: "/other/" },
      ],
      [
        { net: "/X", ref: "R1", pin: "1" },
        { net: "/X", ref: "R2", pin: "1" },
        { net: "/Y", ref: "R3", pin: "1" },
      ],
    );
    for (const sheet of ["power", "/power", "/power/"]) {
      const r = netlist(t, { sheet });
      expect(r.sheets).toEqual(["/", "/power/", "/other/"]);
      expect(r.parts.map((p) => p.ref)).toEqual(["R2"]);
      expect(r.nets.map((n) => n.name)).toEqual(["/X"]);
      expect(r.nets[0]!.nodes).toEqual([
        { ref: "R1", pin: "1", name: "A", type: "passive", external: true },
        { ref: "R2", pin: "1", name: "A", type: "passive" },
      ]);
    }
  });

  it("ignores fields it does not know", () => {
    const extra = text.replace('(tool "Eeschema 10.0.8")', '(tool "Eeschema 10.0.8")\n(future_field (a "b") 42)').replace('(ref "R1")', '(ref "R1") (brand_new (x "y"))').replace('(pintype "passive")', '(pintype "passive") (extra "z")');
    expect(netlist(extra)).toEqual(netlist(text));
  });

  it("parseSexpr handles escaped quotes, backslashes, atoms and nesting", () => {
    expect(parseSexpr('(a "b\\"c" (d e) "f\\\\g" ())')).toEqual(["a", 'b"c', ["d", "e"], "f\\g", []]);
    expect(() => parseSexpr("(a (b)")).toThrow(/unbalanced/);
    expect(() => parseSexpr('(a "b)')).toThrow(/unterminated/);
  });

  it("runs as a command: JSON on stdout, one stderr line and exit 1 on a bad file", () => {
    const run = spawnSync(process.execPath, [NETLIST, FIXTURE], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual(netlist(text));
    expect(run.stdout).toMatch(/^\{\n {2}"tool"/);
    const sheet = spawnSync(process.execPath, [NETLIST, FIXTURE, "--sheet", "power"], { encoding: "utf8" });
    expect(JSON.parse(sheet.stdout).parts).toEqual([]);
    const bad = spawnSync(process.execPath, [NETLIST, NETLIST], { encoding: "utf8" });
    expect(bad.status).toBe(1);
    expect(bad.stdout).toBe("");
    expect(bad.stderr.trim().split("\n")).toHaveLength(1);
    const missing = spawnSync(process.execPath, [NETLIST, join(ROOT, "nope.net")], { encoding: "utf8" });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/^netlist\.mjs: /);
  });
});
