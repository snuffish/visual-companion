import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findTranscript, sessionCwd } from "../../../src/server/session/cwd.js";
import { tempDir } from "../helpers.js";

const ID = "3f21c524-468e-4cbf-aa17-2f754f1e0709";

describe("server/cwd.ts", () => {
  function projects(dirs: string[], lines: string[] = [JSON.stringify({ type: "queue-operation" }), JSON.stringify({ cwd: "/tmp/wt-with-dash/x" })]) {
    const root = tempDir();
    for (const d of dirs) {
      mkdirSync(join(root, d));
      writeFileSync(join(root, d, `${ID}.jsonl`), lines.join("\n"));
    }
    return root;
  }
  it("finds by id and reads cwd from the first record that has one (dashed worktree path)", () => {
    const root = projects(["-tmp-wt-with-dash-x"]);
    expect(sessionCwd(ID, root)).toBe("/tmp/wt-with-dash/x");
  });
  it("errors on 0 and on 2 matches, and on a non-id", () => {
    expect(() => findTranscript(ID, projects([]))).toThrow(/No transcript/);
    expect(() => findTranscript(ID, projects(["a", "b"]))).toThrow(/2 transcripts/);
    expect(() => findTranscript("../../etc/passwd", projects(["a"]))).toThrow(/not a session id/);
  });
});
