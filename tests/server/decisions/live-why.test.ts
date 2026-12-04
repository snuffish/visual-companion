import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { liveWhyBySource, liveWhyCandidates, sourcePath } from "../../../src/server/decisions/live-why.js";
import type { DecisionRecord } from "../../../src/server/decisions/records.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { FakeClock, tempDir } from "../helpers.js";

const rec = (id: string, over: Partial<DecisionRecord> = {}): DecisionRecord => ({
  schema: 1,
  id,
  topic: "toolbar",
  status: "active",
  date: "2026-12-04",
  session: null,
  mockup: { screen: "toolbar.html", contractVersion: 1, path: `${id}-toolbar/mockup.html` },
  pick: { choices: ["b"], labels: { b: "Icons" }, recommended: ["b"], followedRecommendation: true, fields: { confidence: "medium" } },
  rows: [
    { id: "save", region: "Toolbar", label: "Save", look: "dark", content: "", lines: 1, replaces: "", selector: "#save" },
    { id: "undo", region: "Toolbar", label: "Undo", look: "light", content: "", lines: 1, replaces: "" },
  ],
  compare: null,
  code: { agreedHead: null, approvedHead: null, files: ["src/toolbar.tsx"] },
  ...over,
});

function repo() {
  const root = tempDir();
  mkdirSync(join(root, "docs", "decisions"), { recursive: true });
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "toolbar.tsx"), "<button id=\"save\">Save</button>\n");
  writeFileSync(join(root, "docs", "decisions", "0001-toolbar.json"), JSON.stringify(rec("0001")));
  writeFileSync(join(root, "docs", "decisions", "0002-old.json"), JSON.stringify(rec("0002", { status: "superseded", supersededBy: "0001" })));
  return root;
}

describe("why from the live app (D7)", () => {
  it("a source hint inside the repository finds the records that own the file, with the rows in it", async () => {
    const root = repo();
    const r = await liveWhyBySource(root, root, { file: "src/toolbar.tsx" });
    expect(r.note).toBeNull();
    expect(r.records).toEqual([
      { id: "0001", topic: "toolbar", picked: ["Icons (b)"], recommended: ["Icons (b)"], followed: true, confidence: "medium", mockup: true, rows: [{ id: "save", label: "Save", selector: "#save" }] },
    ]);
    // An absolute path (React's debug source) works the same; one outside the repository says so.
    expect((await liveWhyBySource(root, root, { file: join(root, "src/toolbar.tsx") })).records).toHaveLength(1);
    expect(await liveWhyBySource(root, root, { file: "/elsewhere/x.tsx" })).toEqual({ records: [], note: "/elsewhere/x.tsx is outside the repository." });
    expect((await liveWhyBySource(root, root, { file: "src/other.tsx" })).note).toBe("No active decision record lists src/other.tsx.");
    expect(sourcePath(root, root, "file:///x/y")).toBeNull();
  });

  it("without a hint: the active records' rows that carry a selector, for the frame to test", () => {
    const root = repo();
    expect(liveWhyCandidates(root)).toEqual([expect.objectContaining({ id: "0001", rows: [{ id: "save", label: "Save", selector: "#save" }] })]);
  });

  it("the Hub answers live-why by source or with candidates, and once per page load, file and line", async () => {
    const root = repo();
    let looked = 0;
    const files = new SessionFiles(tempDir(), "app");
    const hub = new Hub({
      files,
      context: { cwd: root, forkOf: null, sessionId: null },
      screenUrl: (id) => id,
      clock: new FakeClock(),
      repoRoot: async () => {
        looked++;
        return root;
      },
    });
    const got: ServerMsg[] = [];
    const t: Client = { send: (m) => void got.push(m) };
    hub.handle(t, { type: "live-why", pick: "p1", load: "L1", source: { file: "src/toolbar.tsx", line: 1 } });
    hub.handle(t, { type: "live-why", pick: "p2", load: "L1" });
    await new Promise((r) => setTimeout(r, 200));
    const results = got.filter((m) => m.type === "live-why-result") as Extract<ServerMsg, { type: "live-why-result" }>[];
    expect(results.find((r) => r.pick === "p1")).toMatchObject({ via: "source", records: [{ id: "0001" }] });
    expect(results.find((r) => r.pick === "p2")).toMatchObject({ via: "selector", records: [{ id: "0001", rows: [{ selector: "#save" }] }] });
    expect(looked).toBe(2);
  });
});
