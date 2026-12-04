import { describe, expect, it } from "vitest";
import { allDecisions, latestDecisions } from "../../../src/server/cli/decisions.js";
import { writeLastSession } from "../../../src/server/session/last-session.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const A = "aaaaaaaa-0000-0000-0000-000000000000";
const B = "bbbbbbbb-0000-0000-0000-000000000000";
const C = "cccccccc-0000-0000-0000-000000000000";

/** Three vc runs: A, then B forked from A, and an unrelated C; plus one pick made before any session id. */
function repo() {
  const root = tempDir();
  const r1 = new SessionFiles(root, "run1");
  r1.session = A;
  r1.writeResult({ screen: "layout.html", choices: ["a"], timestamp: 1000 });
  const r2 = new SessionFiles(root, "run2");
  r2.appendScreenLog({ t: "continues", session: B, from: A, at: 2000 });
  r2.session = B;
  r2.writeResult({ screen: "colors.html", choices: ["dark"], via: "vc show", timestamp: 3000 });
  r2.appendLog({ type: "compare-approved", screen: "colors.html", head: null, timestamp: 3500 });
  const r3 = new SessionFiles(root, "run3");
  r3.session = C;
  r3.writeResult({ screen: "other.html", choices: [], timestamp: 500 });
  r3.session = null;
  r3.writeResult({ screen: "early.html", choices: [], timestamp: 400 });
  return root;
}

describe("server/cli/decisions.ts", () => {
  it("vc decisions: the last session with every pick of the sessions it continues", () => {
    const root = repo();
    writeLastSession(root, { sessionId: B, cwd: "/work/shop", trusted: true, handedOver: false, at: Date.UTC(2026, 11, 4) });
    const md = latestDecisions(root);
    expect(md).toContain(`Session \`${B}\` in \`/work/shop\`, last run 2026-12-04T00:00:00.000Z. It continues \`${A}\`.`);
    expect(md.indexOf("## 1. layout.html")).toBeLessThan(md.indexOf("## 2. colors.html"));
    expect(md).toContain("- **From:** a terminal session (`vc show`)");
    expect(md).not.toContain("other.html");
    expect(md).not.toContain("vc writes this file");
  });

  it("vc decisions with no vc session yet is an error", () => {
    expect(() => latestDecisions(tempDir())).toThrow(/No vc session for this repository yet/);
  });

  it("vc decisions --all: every session oldest first, each with its own picks only", () => {
    const md = allDecisions(repo());
    const order = ["## Unknown session", `## Session \`${C}\``, `## Session \`${A}\``, `## Session \`${B}\``].map((h) => md.indexOf(h));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(md).toContain(`## Session \`${B}\`\n\nFirst entry 1970-01-01T00:00:03.000Z. Continues \`${A}\`.\n\n### 1. colors.html`);
    expect(md.match(/layout\.html/g)).toHaveLength(1);
    expect(md.match(/^# Decisions$/gm)).toHaveLength(1);
  });

  it("vc decisions --all with nothing logged says so", () => {
    expect(allDecisions(tempDir())).toBe("# Decisions\n\nEvery vc session of this repository, oldest first.\n\nNothing sent yet.\n");
  });
});

describe("vc decisions revoke", () => {
  it("marks a JSON record revoked with its reason, a legacy one in its .md only, and refuses twice", async () => {
    const { mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { revokeRecord } = await import("../../../src/server/cli/decisions.js");
    const root = tempDir();
    const dir = join(root, "docs", "decisions");
    mkdirSync(dir, { recursive: true });
    const rec = { schema: 1, id: "0002", topic: "t", status: "active", date: "d", session: null, mockup: { screen: "t.html", contractVersion: 1, path: null }, pick: null, rows: [], compare: null, code: { agreedHead: null, approvedHead: null, files: [] } };
    writeFileSync(join(dir, "0002-t.json"), JSON.stringify(rec));
    writeFileSync(join(dir, "0002-t.md"), "# 0002. t\n\n- **Status:** Approved\n");
    writeFileSync(join(dir, "0001-old.md"), "# 0001. old\n\n- **Status:** Approved\n");
    const when = new Date("2026-12-04T00:00:00Z");
    expect(revokeRecord(root, "2", "dropped", when)).toContain("Revoked decision record 0002");
    expect(JSON.parse(readFileSync(join(dir, "0002-t.json"), "utf8"))).toMatchObject({ status: "revoked", revoked: { reason: "dropped", date: "2026-12-04" } });
    expect(readFileSync(join(dir, "0002-t.md"), "utf8")).toContain("- **Status:** Revoked on 2026-12-04: dropped");
    expect(() => revokeRecord(root, "0002", "again", when)).toThrow(/already revoked/);
    expect(revokeRecord(root, "0001", "old", when)).toContain("legacy");
    expect(() => revokeRecord(root, "0009", "x", when)).toThrow(/no decision record 0009/);
  });
});
