import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Contract } from "../../../src/server/decisions/contract.js";
import { decisionLog } from "../../../src/server/decisions/decision-log.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { findContracts, findDecisionLines, lineage } from "../../../src/server/session/session-history.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { FakeClock, tempDir } from "../helpers.js";

const X = "11111111-1111-1111-1111-111111111111";
const Y = "22222222-2222-2222-2222-222222222222";
const Z = "33333333-3333-3333-3333-333333333333";
const tab: Client = { send: () => {} };

function run(root: string, name: string) {
  const files = new SessionFiles(root, name);
  const hub = new Hub({ files, context: { cwd: "/w", forkOf: null, sessionId: null }, screenUrl: (id) => id, clock: new FakeClock() });
  hub.connect(tab);
  return { hub, files };
}

const contract = (screen: string, state: Contract["state"], updatedAt: number): Contract => ({
  screen,
  version: 1,
  state,
  reminded: false,
  file: `contract-${screen}`,
  rows: [{ id: "r1", region: "Header", label: "Save", look: "dark filled", content: "", lines: 1, replaces: "", agreed: state !== "proposed", note: "" }],
  updatedAt,
});

async function pick(hub: Hub, file: string, choice: string) {
  const shown = hub.screens.show(file, "<p>x</p>");
  hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: [choice] } });
  await shown;
}

/** What main's restoreSession does when a run picks up `from`. */
function restore(hub: Hub, files: SessionFiles, roots: string[], from: string) {
  hub.continueFrom(from);
  const chain = new Set(lineage(roots, from));
  hub.contracts.load(findContracts(roots, chain));
  decisionLog(files).continue({ lineage: chain, inherited: findDecisionLines(roots, chain, files.dir) });
}

describe("contracts and decisions across vc runs", () => {
  it("a fork of a fork gets the first run's contract and every earlier pick", async () => {
    const root = tempDir();
    // Run 1, session X: a pick and an agreed contract.
    const r1 = run(root, "run1");
    r1.hub.setContext({ sessionId: X });
    await pick(r1.hub, "layout.html", "b");
    r1.hub.contracts.save(contract("layout.html", "agreed", 1000));

    // Run 2 forks X; the agent reports its new id Y. One more pick there.
    const r2 = run(root, "run2");
    restore(r2.hub, r2.files, [root], X);
    expect(r2.hub.contracts.status()).toMatchObject({ screen: "layout.html", state: "agreed" });
    r2.hub.setContext({ sessionId: Y });
    await pick(r2.hub, "colors.html", "dark");
    expect(lineage([root], Y)).toEqual([Y, X]);

    // Run 3 forks Y: X's contract and both picks come back.
    const r3 = run(root, "run3");
    restore(r3.hub, r3.files, [root], Y);
    expect(r3.hub.contracts.status()).toMatchObject({ screen: "layout.html", state: "agreed", open: 0 });
    const md = readFileSync(join(r3.files.dir, "decisions.md"), "utf8");
    expect(md.indexOf("layout.html")).toBeGreaterThan(0);
    expect(md.indexOf("colors.html")).toBeGreaterThan(md.indexOf("layout.html"));
    // A new pick in run 3 lands after the inherited ones.
    r3.hub.setContext({ sessionId: Z });
    await pick(r3.hub, "nav.html", "left");
    const after = readFileSync(join(r3.files.dir, "decisions.md"), "utf8");
    expect(["## 1. layout.html", "## 2. colors.html", "## 3. nav.html"].every((h) => after.includes(h))).toBe(true);
  });

  it("results, compare lines and contracts carry the session they were made in", async () => {
    const root = tempDir();
    const r = run(root, "run1");
    r.hub.setContext({ sessionId: X });
    await pick(r.hub, "a.html", "x");
    r.files.appendLog({ type: "compare-approved", screen: "a.html", timestamp: 5 });
    r.hub.contracts.save(contract("a.html", "proposed", 1));
    const lines = readFileSync(join(r.files.dir, "results.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.session)).toEqual([X, X]);
    expect(JSON.parse(readFileSync(join(r.files.dir, "contract-a.json"), "utf8")).session).toBe(X);
  });

  it("the latest contract per mockup wins; other sessions and this run's own lines are left out", async () => {
    const root = tempDir();
    const a = run(root, "a");
    a.hub.setContext({ sessionId: X });
    a.hub.contracts.save(contract("one.html", "agreed", 10));
    const b = run(root, "b");
    b.hub.setContext({ sessionId: X });
    b.hub.contracts.save(contract("one.html", "built", 20));
    b.hub.contracts.save(contract("two.html", "proposed", 5));
    await pick(b.hub, "one.html", "y");
    const c = run(root, "c");
    c.hub.setContext({ sessionId: Y });
    c.hub.contracts.save(contract("one.html", "approved", 99));

    const found = findContracts([root], new Set([X]));
    expect(found.map((k) => [k.screen, k.state]).sort()).toEqual([["one.html", "built"], ["two.html", "proposed"]]);
    expect(findDecisionLines([root], new Set([X]), b.files.dir)).toEqual([]);
    expect(findDecisionLines([root], new Set([X]), a.files.dir)).toHaveLength(1);

    const d = run(root, "d");
    d.hub.contracts.load(found);
    expect(d.hub.contracts.status()).toMatchObject({ screen: "one.html", state: "built" });
  });

  it("an in-place resume writes no continues line; a reset forgets inherited lines", () => {
    const root = tempDir();
    const r = run(root, "run1");
    r.hub.setContext({ sessionId: X });
    r.hub.continueFrom(X);
    expect(lineage([root], X)).toEqual([X]);
    decisionLog(r.files).continue({ lineage: [], inherited: [{ screen: "old.html" }] });
    r.hub.reset({ cwd: "/w", forkOf: null, sessionId: null });
    expect(decisionLog(r.files).lines("run")).toEqual([]);
  });

  it("lineage stops on a loop", () => {
    const root = tempDir();
    const r = run(root, "run1");
    r.files.appendScreenLog({ t: "continues", session: X, from: Y, at: 1 });
    r.files.appendScreenLog({ t: "continues", session: Y, from: X, at: 2 });
    expect(lineage([root], X)).toEqual([X, Y]);
  });
});
