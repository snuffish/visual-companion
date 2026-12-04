import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { activeRecords, findRecord, loadRecords, recordFields, setRecordStatus, topicOf, validateRecord, type DecisionRecord } from "../../../src/server/decisions/records.js";
import { tempDir } from "../helpers.js";

export const record = (over: Partial<DecisionRecord> = {}): DecisionRecord => ({
  schema: 1,
  id: "0002",
  topic: "layout",
  status: "active",
  date: "2026-12-04",
  session: null,
  mockup: { screen: "layout-v2.html", contractVersion: 1, path: "0002-layout-v2/mockup.html" },
  pick: null,
  rows: [{ id: "r0", region: "Header", label: "Save", look: "dark", content: "", lines: 1, replaces: "", selector: "#save" }],
  compare: null,
  code: { agreedHead: null, approvedHead: null, files: ["src/a.ts"] },
  ...over,
});

function repoWith(files: Record<string, string>) {
  const root = tempDir();
  const dir = join(root, "docs", "decisions");
  mkdirSync(dir, { recursive: true });
  for (const [n, text] of Object.entries(files)) writeFileSync(join(dir, n), text);
  return { root, dir };
}

describe("server/records.ts", () => {
  it("topics drop -vN; records keep the fields a record shows, drawings without strokes or crops", () => {
    expect(topicOf("layout-v3.html")).toBe("layout");
    expect(topicOf("layout.html")).toBe("layout");
    const d = { x: 0, y: 0, w: 1, h: 1, width: 10, note: "n", elements: [], strokes: [[[0, 0]]], image: "/tmp/x.png" };
    expect(recordFields({ verdict: "defer", scores: { a: { x: 1 } }, drawings: [d], other: 1 })).toEqual({ scores: { a: { x: 1 } }, drawings: [{ x: 0, y: 0, w: 1, h: 1, width: 10, note: "n", elements: [] }] });
  });

  it("loads JSON records, lists a .md without JSON as legacy, and reports broken JSON", () => {
    const { root } = repoWith({
      "0001-old.md": "# 0001. old\n\n- **Status:** Approved\n",
      "0002-layout-v2.md": "# 0002. layout-v2\n",
      "0002-layout-v2.json": JSON.stringify(record()),
      "0003-bad.json": "{",
      "0004-wrong.json": JSON.stringify(record({ id: "0009" })),
      "0005-x.json": JSON.stringify({ ...record({ id: "0005" }), status: "superseded" }),
      "README.md": "x",
    });
    const found = loadRecords(root);
    expect(found.map((f) => [f.id, f.kind])).toEqual([
      ["0001", "legacy"],
      ["0002", "json"],
      ["0003", "invalid"],
      ["0004", "invalid"],
      ["0005", "invalid"],
    ]);
    expect(found[0]).toMatchObject({ title: "0001. old" });
    expect(found[4]).toMatchObject({ error: expect.stringContaining("supersededBy") });
    expect(activeRecords(found).map((r) => r.id)).toEqual(["0002"]);
    expect(findRecord(root, "2")?.id).toBe("0002");
    expect(findRecord(root, "0042")).toBeNull();
    expect(loadRecords(tempDir())).toEqual([]);
  });

  it("validates the fields tools rely on", () => {
    expect(validateRecord(record())).toEqual([]);
    expect(validateRecord({ ...record(), schema: 2, id: "12", rows: "x" })).toEqual(expect.arrayContaining(["schema must be 1", "id must be four digits", "rows must be a list of contract rows"]));
    expect(validateRecord(record({ status: "revoked" }))).toContain("a revoked record needs revoked.reason");
  });

  it("changes only the status of a record: JSON status fields and the .md status line", () => {
    const md = "# 0002. layout-v2\n\n- **Status:** Approved\n- **Date:** 2026-12-04\n\nBody stays.\n";
    const { root, dir } = repoWith({ "0002-layout-v2.md": md, "0002-layout-v2.json": JSON.stringify(record(), null, 2) + "\n", "0001-old.md": "# 0001. old\n\n- **Status:** Approved\n" });
    setRecordStatus(root, findRecord(root, "0002")!, { status: "superseded", supersededBy: "0003" });
    const json = JSON.parse(readFileSync(join(dir, "0002-layout-v2.json"), "utf8")) as DecisionRecord;
    expect(json).toEqual({ ...record(), status: "superseded", supersededBy: "0003" });
    expect(Object.keys(json).slice(0, 5)).toEqual(["schema", "id", "topic", "status", "supersededBy"]);
    expect(readFileSync(join(dir, "0002-layout-v2.md"), "utf8")).toBe(md.replace("- **Status:** Approved", "- **Status:** Superseded by 0003"));
    setRecordStatus(root, findRecord(root, "0001")!, { status: "revoked", revoked: { reason: "gone", date: "2026-12-05" } });
    expect(readFileSync(join(dir, "0001-old.md"), "utf8")).toContain("- **Status:** Revoked on 2026-12-05: gone");
  });
});
