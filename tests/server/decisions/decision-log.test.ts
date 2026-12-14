import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { decisionLog } from "../../../src/server/decisions/decision-log.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const run = (session: string | null = "s1") => {
  const files = new SessionFiles(tempDir(), "app1");
  files.session = session;
  return { files, log: decisionLog(files), md: () => readFileSync(join(files.dir, "decisions.md"), "utf8") };
};

describe("server/decisions/decision-log.ts", () => {
  it("is one log per session's files", () => {
    const { files, log } = run();
    expect(decisionLog(files)).toBe(log);
  });

  it("appending a pick or an event rebuilds decisions.md at once", () => {
    const { log, md } = run();
    log.appendPick({ screen: "a.html", choices: ["x"], timestamp: 1 });
    expect(md()).toContain("1. a.html");
    log.appendEvent({ type: "compare-approved", screen: "a.html", head: "0123456789abcdef", compare: "compare-a-1.html", timestamp: 2 });
    expect(md()).toContain("**Build approved:** at `0123456789ab`");
    expect(log.picks()).toHaveLength(1);
    expect(log.events("compare-approved")).toHaveLength(1);
  });

  it("an earlier run's lines come first in every read and in decisions.md", () => {
    const { log, md } = run("s2");
    log.continue({ lineage: ["s1"], inherited: [{ screen: "old.html", choices: ["b"], session: "s1" }] });
    expect(md()).toContain("1. old.html");
    log.appendPick({ screen: "new.html", choices: ["a"] });
    expect(log.picks().map((p) => p.screen)).toEqual(["old.html", "new.html"]);
    expect(md()).toContain("2. new.html");
  });

  it("scopes: run reads the whole folder; lineage keeps lines of the chain and of no session", () => {
    const { files, log } = run("s2");
    log.continue({ lineage: ["s1"], inherited: [] });
    log.appendPick({ screen: "mine.html" });
    files.session = "s1";
    log.appendPick({ screen: "chain.html" });
    files.session = "s9";
    log.appendPick({ screen: "stranger.html" });
    files.session = "s2";
    // A line written before any session was known.
    appendFileSync(join(files.dir, "results.jsonl"), JSON.stringify({ screen: "early.html" }) + "\n");
    const names = (scope: "run" | "lineage") => log.picks(scope).map((p) => p.screen);
    expect(names("run")).toEqual(["mine.html", "chain.html", "stranger.html", "early.html"]);
    expect(names("lineage")).toEqual(["mine.html", "chain.html", "early.html"]);
  });

  it("the sessions of inherited lines join the lineage; reset forgets both", () => {
    const { files, log } = run("s2");
    log.continue({ lineage: [], inherited: [{ screen: "old.html", session: "s1" }] });
    files.session = "s1";
    log.appendPick({ screen: "again.html" });
    files.session = "s2";
    expect(log.picks("lineage").map((p) => p.screen)).toEqual(["old.html", "again.html"]);
    log.reset();
    expect(log.lines("run").map((l) => l.screen)).toEqual(["again.html"]);
    expect(log.picks("lineage").map((p) => p.screen)).toEqual([]);
  });

  it("a torn last line is skipped", () => {
    const { files, log } = run();
    log.appendPick({ screen: "a.html" });
    appendFileSync(join(files.dir, "results.jsonl"), '{"screen": "half');
    expect(log.picks()).toHaveLength(1);
  });

  it("a failed rebuild warns and the pick stays recorded", () => {
    const { files, log } = run();
    mkdirSync(join(files.dir, "decisions.md"));
    const warn = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(() => log.appendPick({ screen: "a.html" })).not.toThrow();
      expect(warn.mock.calls.join("")).toMatch(/could not write decisions\.md/);
      expect(log.picks()).toHaveLength(1);
    } finally {
      warn.mockRestore();
      rmSync(join(files.dir, "decisions.md"), { recursive: true });
    }
  });

  it("a failed pick write throws: nothing was recorded", () => {
    const { files, log } = run();
    chmodSync(files.dir, 0o500);
    try {
      expect(() => log.appendPick({ screen: "a.html" })).toThrow();
    } finally {
      chmodSync(files.dir, 0o700);
    }
    expect(existsSync(join(files.dir, "results.jsonl"))).toBe(false);
  });
});
