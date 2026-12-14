import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { annotations, checkRecords, driftWarnings, formatReport, staticCheck } from "../../../src/server/decisions/check.js";
import { loadRecords, type DecisionRecord, type JsonRecord } from "../../../src/server/decisions/records.js";
import { runCheck } from "../../../src/server/cli/check.js";
import { parseArgs } from "../../../src/server/cli/args.js";
import { tempDir } from "../helpers.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8" }).trim();

const rec = (id: string, over: Partial<DecisionRecord> = {}): DecisionRecord => ({
  schema: 1,
  id,
  topic: "t",
  status: "active",
  date: "2026-12-04",
  session: null,
  mockup: { screen: "t.html", contractVersion: 1, path: null },
  pick: null,
  rows: [],
  compare: null,
  code: { agreedHead: null, approvedHead: null, files: ["src/a.ts"] },
  ...over,
});

function write(root: string, files: Record<string, string>) {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), text);
  }
}

const D = "docs/decisions";

describe("vc check, static mode", () => {
  it("validates records: JSON, mockup copy, supersede links both ways, duplicate numbers", () => {
    const root = tempDir();
    write(root, {
      [`${D}/0001-a.json`]: JSON.stringify(rec("0001", { status: "superseded", supersededBy: "0002" })),
      [`${D}/0001-a.md`]: "x",
      [`${D}/0002-b.json`]: JSON.stringify(rec("0002", { supersedes: "0001", mockup: { screen: "b.html", contractVersion: 1, path: "0002-b/mockup.html" } })),
      [`${D}/0003-c.json`]: JSON.stringify(rec("0003", { supersedes: "0001" })),
      [`${D}/0004-d.json`]: "{",
      [`${D}/0000-old.md`]: "# 0000. old",
    });
    const f = checkRecords(root, loadRecords(root));
    const msgs = f.map((x) => `${x.level} ${x.message}`);
    expect(msgs).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^error Record 0002: its mockup copy docs\/decisions\/0002-b\/mockup.html is missing/),
        "error Record 0003 supersedes 0001, but 0001 is not marked superseded by 0003.",
        expect.stringMatching(/^error Record 0004 is not valid/),
        "warning Record 0002 has no .md beside its JSON.",
      ]),
    );
    expect(msgs.some((m) => m.includes("0000"))).toBe(false);
  });

  it("refuses record paths outside docs/decisions and never reads them", async () => {
    const { inRecordsDir } = await import("../../../src/server/decisions/records.js");
    const { liveCheck } = await import("../../../src/server/decisions/check-live.js");
    const root = tempDir();
    const escape = "../../../../etc/passwd";
    write(root, {
      [`${D}/0001-a.json`]: JSON.stringify(rec("0001", { mockup: { screen: "a.html", contractVersion: 1, path: escape } })),
      [`${D}/0002-b.json`]: JSON.stringify(rec("0002", { mockup: { screen: "b.html", contractVersion: 1, path: "0002-b/other.html" } })),
      [`${D}/0003-c.json`]: JSON.stringify(rec("0003", { compare: { path: "https://evil.example/", widths: [], themes: [], pairs: [], screen: "c.html" } })),
    });
    expect(loadRecords(root).map((f) => f.kind)).toEqual(["invalid", "invalid", "invalid"]);
    expect(inRecordsDir(root, escape)).toBeNull();
    expect(inRecordsDir(root, "..")).toBeNull();
    expect(inRecordsDir(root, "0001-a/mockup.html")).toBe(join(root, D, "0001-a", "mockup.html"));
    // A record handed in past validation (a caller's own) still cannot read outside the folder.
    const forged = { kind: "json" as const, id: "0001", slug: "a", md: null, json: "0001-a.json", record: rec("0001", { mockup: { screen: "a.html", contractVersion: 1, path: escape } }) };
    expect(checkRecords(root, [forged]).map((f) => f.message)).toEqual([expect.stringContaining("no .md"), expect.stringContaining("leaves docs/decisions")]);
    const runtime = tempDir();
    write(runtime, { "frame.css": "", "runtime.js": "" });
    const shoot = async () => {
      throw new Error("must not shoot");
    };
    const r = await liveCheck(root, [forged], "http://localhost:3000", 2, { runtimeDir: runtime, shoot });
    expect(r.live[0]!.skipped).toBe("its mockup path leaves docs/decisions");
  });

  it("warns about changed files active records own, but not for a record that changes with them", () => {
    const root = tempDir();
    write(root, { [`${D}/0001-a.json`]: JSON.stringify(rec("0001")), [`${D}/0002-b.json`]: JSON.stringify(rec("0002", { code: { agreedHead: null, approvedHead: null, files: ["src/b.ts"] } })) });
    const active = loadRecords(root) as JsonRecord[];
    const w = driftWarnings(active, ["src/a.ts", "src/b.ts", `${D}/0002-b.json`, "README.md"]);
    expect(w).toEqual([expect.objectContaining({ level: "warning", record: "0001", file: "src/a.ts", message: expect.stringContaining("supersedes 0001") })]);
  });

  it("--base reads the git diff since the merge base; warnings pass unless --fail-on warn", async () => {
    const root = tempDir();
    git(root, "init", "-q", "-b", "main");
    write(root, { "src/a.ts": "1", [`${D}/0001-a.json`]: JSON.stringify(rec("0001")), [`${D}/0001-a.md`]: "# 0001" });
    git(root, "add", "-A");
    git(root, "commit", "-qm", "base");
    git(root, "checkout", "-qb", "feature");
    write(root, { "src/a.ts": "2" });
    git(root, "commit", "-qam", "change");
    write(root, { "src/new.ts": "untracked" });
    const r = await staticCheck(root, { base: "main" });
    expect(r.changed).toEqual(["src/a.ts", "src/new.ts"]);
    expect(r).toMatchObject({ code: 0, records: { active: 1 }, findings: [{ level: "warning", file: "src/a.ts" }] });
    expect((await staticCheck(root, { base: "main", failOnWarn: true })).code).toBe(1);
    expect(formatReport(r)).toContain("OK with 1 warning.");
    expect(annotations(r.findings)).toMatch(/^::warning file=src\/a.ts,title=Decision 0001::src\/a.ts implements decision 0001/);
    const bad = await runCheck(parseArgs(["check", "--base", "nope"]).check!, { cwd: root, root });
    expect(bad).toMatchObject({ code: 2, setupError: expect.stringContaining("--base nope") });
    expect((await runCheck(parseArgs(["check", "--only", "9"]).check!, { cwd: root, root })).code).toBe(2);
    expect((await runCheck(parseArgs(["check", "--only", "1"]).check!, { cwd: root, root })).code).toBe(0);
  });

  it("parses its flags", () => {
    expect(parseArgs(["check"]).check).toEqual({ base: null, url: null, tolerance: 2, only: null, failOnWarn: false, json: false });
    expect(parseArgs(["check", "--base=origin/main", "--url", "http://localhost:3000", "--tolerance", "5", "--only", "3,12", "--fail-on", "warn", "--json"]).check).toEqual({
      base: "origin/main",
      url: "http://localhost:3000",
      tolerance: 5,
      only: ["0003", "0012"],
      failOnWarn: true,
      json: true,
    });
    expect(() => parseArgs(["check", "--tolerance", "x"])).toThrow(/tolerance/);
    expect(() => parseArgs(["check", "--only", "a"])).toThrow(/record numbers/);
    expect(() => parseArgs(["check", "--fail-on", "x"])).toThrow(/warn or error/);
    expect(() => parseArgs(["check", "--x"])).toThrow(/Unknown argument/);
  });
});

describe("vc check --url mockup server", () => {
  it("serves a record's files/ as images only, each with the file CSP", async () => {
    const { MockupServer } = await import("../../../src/server/decisions/check-live.js");
    const { FILE_CSP } = await import("../../../src/server/http/files.js");
    const root = tempDir();
    write(root, {
      [`${D}/0001-a.json`]: JSON.stringify(rec("0001", { mockup: { screen: "a.html", contractVersion: 1, path: "0001-a/mockup.html" } })),
      [`${D}/0001-a/mockup.html`]: '<img src="files/p.png">',
      [`${D}/0001-a/files/p.png`]: "png",
      [`${D}/0001-a/files/x.html`]: "<script>alert(1)</script>",
      [`${D}/0001-a/files/x.js`]: "alert(1)",
    });
    const records = new Map((loadRecords(root) as JsonRecord[]).map((f) => [f.id, f]));
    const server = new MockupServer(root, records, { css: "", js: "" });
    await server.listen();
    try {
      const png = await fetch(`${server.url("0001")}files/p.png`);
      expect(png.status).toBe(200);
      expect(png.headers.get("content-type")).toBe("image/png");
      expect(png.headers.get("content-security-policy")).toBe(FILE_CSP);
      for (const name of ["x.html", "x.js", "missing.png"]) expect((await fetch(`${server.url("0001")}files/${name}`)).status).toBe(404);
    } finally {
      await server.close();
    }
  });
});

describe("vc check, live mode without a browser", () => {
  it("skips records it cannot shoot, keeps paths on the origin, and fails setup without a runtime", async () => {
    const { liveCheck, LiveSetupError } = await import("../../../src/server/decisions/check-live.js");
    const root = tempDir();
    const compare = { path: "/a", widths: [400], themes: ["light" as const], pairs: [{ width: 400, theme: "light" as const, percent: 90 }], screen: "c.html" };
    write(root, {
      [`${D}/0001-a.json`]: JSON.stringify(rec("0001")),
      [`${D}/0002-b.json`]: JSON.stringify(rec("0002", { mockup: { screen: "b.html", contractVersion: 1, path: "0002-b/mockup.html" } })),
      [`${D}/0003-c.json`]: JSON.stringify(rec("0003", { mockup: { screen: "c.html", contractVersion: 1, path: "0003-c/mockup.html" }, compare: { ...compare, path: "//evil.example/x" } })),
      [`${D}/0003-c/mockup.html`]: "<p>c</p>",
      [`${D}/0004-d.json`]: JSON.stringify(rec("0004", { mockup: { screen: "d.html", contractVersion: 1, path: "0004-d/mockup.html" }, compare })),
      [`${D}/0004-d/mockup.html`]: "<p>d</p>",
    });
    const runtime = tempDir();
    write(runtime, { "frame.css": "", "runtime.js": "" });
    const { PNG } = await import("pngjs");
    const png = PNG.sync.write(new PNG({ width: 4, height: 4 }));
    const shots: string[] = [];
    const shoot = async (url: string) => (shots.push(url), { png, finalUrl: url.includes("/cap/") ? url : "http://localhost:3000/a", probes: {} });
    const loaded = loadRecords(root);
    // Validation already refuses a page path that leaves the origin; the live check still guards it.
    expect(loaded[2]).toMatchObject({ kind: "invalid", error: expect.stringContaining("/-rooted page path") });
    const evil = rec("0003", { mockup: { screen: "c.html", contractVersion: 1, path: "0003-c/mockup.html" }, compare: { ...compare, path: "//evil.example/x" } });
    loaded[2] = { kind: "json", id: "0003", slug: "c", md: null, json: "0003-c.json", record: evil };
    const found = loaded as JsonRecord[];
    const r = await liveCheck(root, found, "http://localhost:3000", 2, { runtimeDir: runtime, shoot });
    expect(r.live.map((l) => [l.id, l.skipped ?? "shot"])).toEqual([
      ["0001", "it has no mockup copy (left out)"],
      ["0002", "its mockup copy is missing"],
      ["0003", "its page path leaves the origin"],
      ["0004", "shot"],
    ]);
    expect(shots.filter((u) => !u.includes("/cap/"))).toEqual(["http://localhost:3000/a"]);
    expect(r.live[3]!.pairs).toEqual([{ width: 400, theme: "light", percent: 100, approved: 90, drop: -10 }]);
    expect(r.findings.filter((f) => f.level === "error").map((f) => f.record)).toEqual(["0003"]);
    await expect(liveCheck(root, found, "http://localhost:3000", 2, { runtimeDir: tempDir(), shoot })).rejects.toBeInstanceOf(LiveSetupError);
    await expect(liveCheck(root, found, "https://example.com", 2, { runtimeDir: runtime, shoot })).rejects.toThrow(/on this machine/);
  });
});
