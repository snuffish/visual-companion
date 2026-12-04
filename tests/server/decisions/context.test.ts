import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DecisionHints, INDEX_MAX_LINES, recordsIndex } from "../../../src/server/decisions/context.js";
import type { DecisionRecord } from "../../../src/server/decisions/records.js";
import { tempDir } from "../helpers.js";

const rec = (n: number, over: Partial<DecisionRecord> = {}): DecisionRecord => ({
  schema: 1,
  id: String(n).padStart(4, "0"),
  topic: `topic-${n}`,
  status: "active",
  date: "2026-12-04",
  session: null,
  mockup: { screen: `t${n}.html`, contractVersion: 1, path: null },
  pick: { choices: ["b"], labels: { b: "Icons" }, fields: {} },
  rows: [],
  compare: null,
  code: { agreedHead: null, approvedHead: null, files: [`src/f${n}.ts`] },
  ...over,
});

function repo(records: DecisionRecord[]) {
  const root = tempDir();
  const dir = join(root, "docs", "decisions");
  mkdirSync(dir, { recursive: true });
  for (const r of records) writeFileSync(join(dir, `${r.id}-x.json`), JSON.stringify(r));
  return root;
}

describe("server/decisions/context.ts", () => {
  it("indexes active records newest first, one line each, capped with a line for the rest", () => {
    expect(recordsIndex(tempDir())).toBe("");
    const root = repo([
      rec(1, { status: "superseded", supersededBy: "0002" }),
      rec(2, { code: { agreedHead: null, approvedHead: null, files: ["README.md", "a.ts", "b.ts", "docs/x.md", "c.ts"] } }),
      rec(3, { pick: null }),
    ]);
    const text = recordsIndex(root);
    expect(text).toContain("## Decisions already made in this repository");
    const lines = text.split("\n").filter((l) => l.startsWith("- "));
    expect(lines).toEqual(["- 0003 topic-3: `src/f3.ts`; mockup agreed as shown", "- 0002 topic-2: `a.ts`, `b.ts`, `c.ts` +2; picked Icons"]);
    const many = recordsIndex(repo(Array.from({ length: INDEX_MAX_LINES + 5 }, (_, i) => rec(i + 1))));
    const manyLines = many.split("\n").filter((l) => l.startsWith("- "));
    expect(manyLines).toHaveLength(INDEX_MAX_LINES + 1);
    expect(manyLines[0]).toMatch(/^- 0045 /);
    expect(manyLines.at(-1)).toContain("…and 5 older active records");
  });

  it("notes an owned file once per session, never denies, and leaves other files alone", () => {
    const root = repo([rec(1, { code: { agreedHead: null, approvedHead: null, files: ["src/a.ts"] } }), rec(2, { code: { agreedHead: null, approvedHead: null, files: ["src/a.ts"] } })]);
    const hints = new DecisionHints();
    const first = hints.forEdit(root, join(root, "src"), "a.ts");
    expect(first).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        additionalContext: expect.stringMatching(/^src\/a.ts implements decision 0002 \(topic-2: picked Icons\), 0001 \(topic-1: picked Icons\)\. Keep to it, or tell the user this change supersedes 0002, 0001\./),
      },
    });
    expect(JSON.stringify(first)).not.toContain("deny");
    expect(hints.forEdit(root, root, join(root, "src", "a.ts"))).toEqual({});
    expect(hints.forEdit(root, root, "src/other.ts")).toEqual({});
    expect(hints.forEdit(root, root, "/elsewhere/a.ts")).toEqual({});
    expect(hints.forEdit(root, root, null)).toEqual({});
    hints.reset();
    expect(hints.forEdit(root, root, "src/a.ts")).not.toEqual({});
  });
});
