import { decisionLog } from "../../../src/server/decisions/decision-log.js";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readResultsLog, renderDecisions } from "../../../src/server/decisions/decisions.js";
import { readSkillRecord, saveSkillRecord, sessionRecords, SKILL_RECORD_MAX_BYTES } from "../../../src/server/decisions/skill-records.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

function run(root = tempDir(), id = "run-1", session = "s1") {
  const files = new SessionFiles(root, id);
  files.session = session;
  return files;
}

describe("server/decisions/skill-records.ts", () => {
  it("save_skill_record writes <skill>-<slug>.md beside decisions.md, logs a skill-record line and lists it in decisions.md", () => {
    const files = run();
    const r = saveSkillRecord(files, { skill: "triage", slug: "42", markdown: "# Triage 42\n\n## Decided\n\n- t1: fix" }, "abc123", 1_000);
    expect(r).toEqual({ status: "saved", file: "triage-42.md", path: join(files.dir, "triage-42.md") });
    expect(readFileSync(join(files.dir, "triage-42.md"), "utf8")).toBe("# Triage 42\n\n## Decided\n\n- t1: fix\n");
    expect(statSync(join(files.dir, "triage-42.md")).mode & 0o777).toBe(0o600);
    expect(readResultsLog(files.dir)).toEqual([{ type: "skill-record", skill: "triage", slug: "42", path: join(files.dir, "triage-42.md"), head: "abc123", timestamp: 1_000, session: "s1" }]);
    const md = readFileSync(join(files.dir, "decisions.md"), "utf8");
    expect(md).toContain("## Records");
    expect(md).toContain("- **triage** `42`: `triage-42.md`, 1970-01-01T00:00:01.000Z");
  });

  it("a second save for the same skill and slug replaces the file; decisions.md lists the latest once", () => {
    const files = run();
    saveSkillRecord(files, { skill: "explain", slug: "server", markdown: "first" }, null, 1);
    const again = saveSkillRecord(files, { skill: "explain", slug: "server", markdown: "second" }, null, 2);
    expect(again.status).toBe("replaced");
    expect(readFileSync(join(files.dir, "explain-server.md"), "utf8")).toBe("second\n");
    expect(readResultsLog(files.dir).filter((l) => l.type === "skill-record")).toHaveLength(2);
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8").match(/explain-server\.md/g)).toHaveLength(1);
  });

  it("takes names, never paths, and caps the Markdown at 64 KB", () => {
    const files = run();
    for (const bad of ["../x", "a/b", "Triage", "", "a".repeat(41), "x.md", 3]) {
      expect(() => saveSkillRecord(files, { skill: bad, slug: "s", markdown: "m" })).toThrow(/skill must be/);
      expect(() => saveSkillRecord(files, { skill: "s", slug: bad, markdown: "m" })).toThrow(/slug must be/);
    }
    expect(() => saveSkillRecord(files, { skill: "s", slug: "s", markdown: "  " })).toThrow(/markdown/);
    expect(() => saveSkillRecord(files, { skill: "s", slug: "s", markdown: "é".repeat(SKILL_RECORD_MAX_BYTES / 2 + 1) })).toThrow(/at most 65536/);
    expect(saveSkillRecord(files, { skill: "s", slug: "s", markdown: "x".repeat(SKILL_RECORD_MAX_BYTES) }).status).toBe("saved");
    expect(readResultsLog(files.dir).filter((l) => l.type === "skill-record")).toHaveLength(1);
  });

  it("read_skill_record finds the latest record of this run, or {found: false}", () => {
    const files = run();
    expect(readSkillRecord(files, { skill: "triage", slug: "42" })).toEqual({ found: false, skill: "triage", slug: "42" });
    saveSkillRecord(files, { skill: "triage", slug: "42", markdown: "one" }, "h1", 5_000);
    expect(readSkillRecord(files, { skill: "triage", slug: "42" })).toEqual({ found: true, skill: "triage", slug: "42", file: "triage-42.md", saved: "1970-01-01T00:00:05.000Z", head: "h1", markdown: "one\n" });
    expect(readSkillRecord(files, { skill: "triage", slug: "43" }).found).toBe(false);
    expect(() => readSkillRecord(files, { skill: "../triage", slug: "42" })).toThrow(/skill must be/);
  });

  it("read_skill_record reads a record an earlier run of a continued session saved, and not another session's", () => {
    const root = tempDir();
    const first = run(root, "run-1", "s1");
    saveSkillRecord(first, { skill: "debug", slug: "login", markdown: "h1 ruled out" }, null, 10);
    const other = run(root, "run-0", "s9");
    saveSkillRecord(other, { skill: "debug", slug: "login", markdown: "another session" }, null, 20);
    // The second run continues s1: main.ts hands it s1's lines (findDecisionLines), not s9's.
    const second = run(root, "run-2", "s2");
    decisionLog(second).continue({ lineage: ["s1"], inherited: readResultsLog(first.dir) });
    expect(readSkillRecord(second, { skill: "debug", slug: "login" })).toMatchObject({ found: true, markdown: "h1 ruled out\n" });
    expect(sessionRecords(second).map((r) => r.markdown)).toEqual(["h1 ruled out\n"]);
    // A newer save in this run wins over the inherited one.
    saveSkillRecord(second, { skill: "debug", slug: "login", markdown: "h2 confirmed" }, null, 30);
    expect(readSkillRecord(second, { skill: "debug", slug: "login" })).toMatchObject({ found: true, markdown: "h2 confirmed\n" });
    // decisions.md names the earlier run's file relative to this folder, then the new one replaces it.
    expect(renderDecisions(decisionLog(second).lines("run").slice(0, 1), { dir: second.dir })).toContain("`../run-1/debug-login.md`");
  });

  it("ignores a skill-record line whose path is not <skill>-<slug>.md in a session folder", () => {
    const files = run();
    const elsewhere = join(tempDir(), "secret.md");
    writeFileSync(elsewhere, "not yours");
    mkdirSync(join(files.dir, "sub"), { recursive: true });
    files.appendLog({ type: "skill-record", skill: "triage", slug: "42", path: elsewhere, head: null, timestamp: 1 });
    expect(readSkillRecord(files, { skill: "triage", slug: "42" }).found).toBe(false);
    files.appendLog({ type: "skill-record", skill: "triage", slug: "42", path: join(files.dir, "sub", "triage-42.md"), head: null, timestamp: 2 });
    expect(readSkillRecord(files, { skill: "triage", slug: "42" }).found).toBe(false);
    // A session folder of the right shape, but under no artifact root vc keeps.
    const stray = join(tempDir(), ".visual-companion", "x");
    mkdirSync(stray, { recursive: true });
    writeFileSync(join(stray, "triage-42.md"), "not a record");
    files.appendLog({ type: "skill-record", skill: "triage", slug: "42", path: join(stray, "triage-42.md"), head: null, timestamp: 3 });
    expect(readSkillRecord(files, { skill: "triage", slug: "42" }).found).toBe(false);
    expect(sessionRecords(files)).toEqual([]);
  });

  it("decisions.md has no Records section without records", () => {
    expect(renderDecisions([{ screen: "a.html", choices: [] }])).not.toContain("Records");
  });
});
