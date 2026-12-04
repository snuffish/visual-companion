import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ContractStore, type Contract } from "../../../src/server/decisions/contract.js";
import { CONFIRM_TOOL, nextNumber, renderDecisionRecord, saveDecision, writeDecisionRecord } from "../../../src/server/decisions/decision-record.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const contract = (over: Partial<Contract> = {}): Contract => ({
  screen: "layout-v2.html",
  version: 2,
  state: "approved",
  reminded: false,
  file: "contract-layout-v2-1.html",
  rows: [{ id: "r0", region: "Header", label: "Save | button", look: "dark,\nfilled", content: "Save", lines: 1, replaces: "", agreed: true, note: "" }],
  updatedAt: 1,
  session: "sess-1",
  ...over,
});

function setup(state: Contract["state"] = "approved") {
  const files = new SessionFiles(tempDir(), "app1");
  files.session = "sess-1";
  const store = new ContractStore(files);
  store.save(contract({ state }));
  files.writeResult({ screen: "layout-v2.html", choices: ["b"], labels: { b: "Toolbar" }, recommended: ["a"], followedRecommendation: false, head: "abc", message: "Toolbar fits\nbetter", timestamp: 1 });
  files.appendLog({ type: "compare-approved", screen: "layout-v2.html", compare: "compare-layout-v2-1.html", head: "0123456789abcdef", timestamp: 2 });
  const repo = tempDir();
  return { files, store, repo };
}

describe("server/decision-record.ts", () => {
  it("renders the pick, the approved commit and an escaped rows table", () => {
    const md = renderDecisionRecord({
      number: 7,
      contract: contract(),
      pick: { screen: "layout-v2.html", choices: ["b"], labels: { b: "Toolbar" }, recommended: ["a"], followedRecommendation: false, message: "why" },
      approved: { head: "0123456789abcdef", compare: "c.html" },
      session: "sess-1",
      date: new Date("2026-12-03T10:00:00Z"),
    });
    expect(md).toContain("# 0007. layout-v2");
    expect(md).toContain("- **Date:** 2026-12-03");
    expect(md).toContain("`0123456789ab`");
    expect(md).toContain("- **Picked:** Toolbar (`b`)");
    expect(md).toContain("(overridden)");
    expect(md).toContain("> why");
    expect(md).toContain("| Header | Save \\| button | dark, filled | Save | 1 | – |");
  });

  it("numbers past the highest record and never overwrites one", () => {
    const repo = tempDir();
    const dir = join(repo, "docs", "decisions");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "0003-old.md"), "x");
    writeFileSync(join(dir, "README.md"), "x");
    expect(nextNumber(dir)).toBe(4);
    writeFileSync(join(dir, "0004-new.md"), "taken");
    // A race: the number looked free when read but the file appeared; the next one is used.
    expect(writeDecisionRecord(repo, (n) => `n=${n}`, "New.html")).toBe(join("docs", "decisions", "0005-new.md"));
    expect(readFileSync(join(dir, "0004-new.md"), "utf8")).toBe("taken");
    expect(readFileSync(join(dir, "0005-new.md"), "utf8")).toBe("n=5");
  });

  it("asks once per repository, writes the record and marks the contract", async () => {
    const { files, store, repo } = setup();
    const confirm = vi.fn(async () => true);
    const deps = { contracts: store, files, cwd: repo, confirm, repoRoot: async () => repo, now: () => new Date("2026-12-03T00:00:00Z") };
    const path = await saveDecision(deps, "layout-v2.html");
    expect(path).toBe(join("docs", "decisions", "0001-layout-v2.md"));
    expect(confirm).toHaveBeenCalledWith(CONFIRM_TOOL, join(repo, "docs", "decisions"));
    const md = readFileSync(join(repo, path), "utf8");
    expect(md).toContain("- **Picked:** Toolbar (`b`)");
    expect(md).toContain("`0123456789ab`");
    expect(md).toContain("> Toolbar fits");
    expect(store.status()?.recorded).toBe(path);
    expect(JSON.parse(readFileSync(join(files.dir, "contract-layout-v2.json"), "utf8")).recorded).toBe(path);
    // Saved already: the same path, no second file.
    expect(await saveDecision(deps, "layout-v2.html")).toBe(path);
    // Another contract in the same repository: no second question.
    store.save(contract({ screen: "other.html" }));
    expect(await saveDecision(deps, "other.html")).toBe(join("docs", "decisions", "0002-other.md"));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("refuses an unapproved contract, and writes nothing when the folder is not allowed", async () => {
    const a = setup("compared");
    const confirm = vi.fn(async () => true);
    await expect(saveDecision({ contracts: a.store, files: a.files, cwd: a.repo, confirm, repoRoot: async () => a.repo }, "layout-v2.html")).rejects.toThrow(/not approved/);
    expect(confirm).not.toHaveBeenCalled();
    const b = setup();
    await expect(saveDecision({ contracts: b.store, files: b.files, cwd: b.repo, confirm: async () => false, repoRoot: async () => b.repo }, "layout-v2.html")).rejects.toThrow(/not allowed/);
    expect(existsSync(join(b.repo, "docs"))).toBe(false);
    expect(b.store.status()?.recorded).toBeUndefined();
  });

  it("hub: save-decision opens the folder card, then posts a notice", async () => {
    const files = new SessionFiles(tempDir(), "app1");
    const repo = tempDir();
    const hub = new Hub({ files, context: { cwd: repo, forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, headSha: async () => null, repoRoot: async () => repo });
    const got: ServerMsg[] = [];
    const tab: Client = { send: (m) => got.push(m) };
    hub.connect(tab);
    hub.contracts.save(contract());
    hub.handle(tab, { type: "save-decision", screen: "layout-v2.html" });
    await new Promise((r) => setTimeout(r, 10));
    const card = got.find((m): m is Extract<ServerMsg, { type: "card" }> => m.type === "card")!.card;
    expect(card).toMatchObject({ kind: "approval", tool: CONFIRM_TOOL, detail: join(repo, "docs", "decisions") });
    hub.handle(tab, { type: "answer", id: card.id, answer: { decision: "allow" } });
    await new Promise((r) => setTimeout(r, 10));
    expect(readdirSync(join(repo, "docs", "decisions"))).toEqual(["0001-layout-v2.md"]);
    expect(got.filter((m) => m.type === "contract").at(-1)).toMatchObject({ contract: { recorded: join("docs", "decisions", "0001-layout-v2.md") } });
    expect(JSON.stringify(got)).toContain("vc does not commit it");
    hub.handle(tab, { type: "save-decision", screen: "missing.html" });
    await new Promise((r) => setTimeout(r, 10));
    expect(got.at(-1)).toEqual({ type: "error", message: "There is no build contract for missing.html." });
  });
});
