import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ContractStore, type Contract } from "../../../src/server/decisions/contract.js";
import {
  allowedRecordRoots,
  buildFiles,
  buildRecord,
  CONFIRM_TOOL,
  SUPERSEDE_TOOL,
  supersedeTarget,
  copyMockup,
  MOCKUP_MAX_BYTES,
  mockupFiles,
  nextNumber,
  saveAllowedRecordRoots,
  saveDecision,
  writeRecordFiles,
} from "../../../src/server/decisions/decision-record.js";
import { loadRecords, renderRecordMd, validateRecord, type DecisionRecord } from "../../../src/server/decisions/records.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

// The real readdirSync, wrapped so one test can show a folder read that missed a racing save's file.
vi.mock("node:fs", async (orig) => {
  const fs = await orig<typeof import("node:fs")>();
  return { ...fs, readdirSync: vi.fn(fs.readdirSync) };
});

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
  it("renders the pick, the approved commit and an escaped rows table from the record object", () => {
    const record = buildRecord({
      id: "0007",
      contract: contract({ agreedHead: "fedcba9876543210", rows: [{ ...contract().rows[0]!, selector: "#save" }] }),
      pick: { screen: "layout-v2.html", choices: ["b"], labels: { b: "Toolbar" }, recommended: ["a"], followedRecommendation: false, message: "why", scores: { b: { speed: 3 } } },
      approved: { type: "compare-approved", head: "0123456789abcdef", compare: "c.html", path: "/settings", widths: [1280], themes: ["light"], pairs: [{ width: 1280, theme: "light", percent: 97.5 }] },
      session: "sess-1",
      date: new Date("2026-12-03T10:00:00Z"),
      files: ["src/a.ts"],
      mockup: { screen: "layout-v2.html", contractVersion: 2, path: "0007-layout-v2/mockup.html" },
    });
    expect(validateRecord(record)).toEqual([]);
    expect(record).toMatchObject({
      schema: 1,
      id: "0007",
      topic: "layout",
      status: "active",
      pick: { choices: ["b"], recommended: ["a"], followedRecommendation: false, fields: { scores: { b: { speed: 3 } } } },
      rows: [{ id: "r0", selector: "#save" }],
      compare: { path: "/settings", widths: [1280], themes: ["light"], pairs: [{ width: 1280, theme: "light", percent: 97.5 }], screen: "c.html" },
      code: { agreedHead: "fedcba9876543210", approvedHead: "0123456789abcdef", files: ["src/a.ts"] },
    });
    const md = renderRecordMd(record, "0007-layout-v2.json");
    expect(md).toContain("# 0007. layout-v2");
    expect(md).toContain("- **Status:** Approved");
    expect(md).toContain("- **Date:** 2026-12-03");
    expect(md).toContain("- **Topic:** `layout`");
    expect(md).toContain("`0123456789ab`");
    expect(md).toContain("- **Agreed at:** `fedcba987654`");
    expect(md).toContain("- **Picked:** Toolbar (`b`)");
    expect(md).toContain("(overridden)");
    expect(md).toContain("> why");
    expect(md).toContain("### Scores");
    expect(md).toContain("| Header | Save \\| button | dark, filled | Save | 1 | – | `#save` |");
    expect(md).toContain("1280 px light 97.5%");
    expect(md).toContain("- `src/a.ts`");
    expect(md).toContain("`0007-layout-v2.json`");
  });

  it("a topic Claude named wins over the mockup stem", () => {
    const mockup = { screen: "layout-v2.html", contractVersion: 2, path: null };
    const r = buildRecord({ id: "0001", contract: contract({ topic: "settings-page" }), pick: null, approved: null, session: null, date: new Date(0), files: [], mockup });
    expect(r.topic).toBe("settings-page");
    expect(r.pick).toBeNull();
    expect(r.compare).toBeNull();
    expect(renderRecordMd(r, "x.json")).toContain("was agreed as shown");
  });

  it("numbers past the highest record and never overwrites one", () => {
    const repo = tempDir();
    const dir = join(repo, "docs", "decisions");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "0003-old.md"), "x");
    writeFileSync(join(dir, "README.md"), "x");
    expect(nextNumber(dir)).toBe(4);
    writeFileSync(join(dir, "0004-new.md"), "taken");
    const make = (id: string): { record: DecisionRecord } => ({
      record: buildRecord({ id, contract: contract({ screen: "New.html" }), pick: null, approved: null, session: null, date: new Date(0), files: [], mockup: { screen: "New.html", contractVersion: 1, path: null } }),
    });
    // A race: the number looked free when read but the file appeared; the next one is used.
    expect(writeRecordFiles(repo, "New.html", make)).toBe(join("docs", "decisions", "0005-new.md"));
    expect(readFileSync(join(dir, "0004-new.md"), "utf8")).toBe("taken");
    expect(readFileSync(join(dir, "0005-new.md"), "utf8")).toContain("# 0005. New");
    expect(JSON.parse(readFileSync(join(dir, "0005-new.json"), "utf8")).id).toBe("0005");
  });

  it("gives up a number another slug took at the same time", () => {
    const repo = tempDir();
    const dir = join(repo, "docs", "decisions");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "0001-other.md"), "the other save");
    // The other save's file was not there yet when this save read the folder for its number.
    vi.mocked(readdirSync).mockImplementationOnce((() => []) as never);
    const make = (id: string): { record: DecisionRecord } => ({
      record: buildRecord({ id, contract: contract({ screen: "New.html" }), pick: null, approved: null, session: null, date: new Date(0), files: [], mockup: { screen: "New.html", contractVersion: 1, path: null } }),
    });
    expect(writeRecordFiles(repo, "New.html", make)).toBe(join("docs", "decisions", "0002-new.md"));
    expect(readdirSync(dir).sort()).toEqual(["0001-other.md", "0002-new.json", "0002-new.md"]);
  });

  it("removes the claimed .md and the mockup copy when the record cannot be written", () => {
    const repo = tempDir();
    const dir = join(repo, "docs", "decisions");
    const src = tempDir();
    writeFileSync(join(src, "p.png"), "png");
    const failing = (_id: string, base: string): { record: DecisionRecord } => {
      copyMockup(dir, base, { html: '<img src="files/p.png">', dir: src });
      throw new Error("disk full");
    };
    expect(() => writeRecordFiles(repo, "New.html", failing)).toThrow("disk full");
    expect(readdirSync(dir)).toEqual([]);
    // The number is free again for the next save.
    const make = (id: string): { record: DecisionRecord } => ({
      record: buildRecord({ id, contract: contract({ screen: "New.html" }), pick: null, approved: null, session: null, date: new Date(0), files: [], mockup: { screen: "New.html", contractVersion: 1, path: null } }),
    });
    expect(writeRecordFiles(repo, "New.html", make)).toBe(join("docs", "decisions", "0001-new.md"));
  });

  it("saves the allowed repositories by temp file and rename, private to the user", () => {
    const state = join(tempDir(), "decision-records.json");
    saveAllowedRecordRoots(state, new Set(["/a", "/b"]));
    expect([...allowedRecordRoots(state)]).toEqual(["/a", "/b"]);
    expect(statSync(state).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(state, ".."))).toEqual(["decision-records.json"]);
  });

  it("copies the mockup and the files it uses, and leaves it out over the cap", () => {
    const src = tempDir();
    writeFileSync(join(src, "pic.png"), "png");
    writeFileSync(join(src, "unused.png"), "png");
    const html = '<img src="files/pic.png"><img src="files/missing.png"><a href="files/../x">x</a>';
    expect(mockupFiles(html)).toEqual(["pic.png", "missing.png"]);
    const dir = tempDir();
    expect(copyMockup(dir, "0001-a", { html, dir: src })).toEqual({ path: "0001-a/mockup.html" });
    expect(readFileSync(join(dir, "0001-a", "mockup.html"), "utf8")).toBe(html);
    expect(readdirSync(join(dir, "0001-a", "files"))).toEqual(["pic.png"]);
    writeFileSync(join(src, "big.png"), Buffer.alloc(MOCKUP_MAX_BYTES));
    const big = copyMockup(dir, "0002-b", { html: '<img src="files/big.png">', dir: src });
    expect(big.path).toBeNull();
    expect(big.omitted).toMatch(/over the 2 MB cap/);
    expect(existsSync(join(dir, "0002-b"))).toBe(false);
    expect(copyMockup(dir, "0003-c", null).omitted).toMatch(/not found/);
  });

  it("counts the build's files from git since the agreed commit and from the edit tools, never the records", async () => {
    const repo = tempDir();
    const changed = vi.fn(async () => ["src/b.ts", "docs/decisions/0001-x.md"]);
    const files = await buildFiles(repo, contract({ agreedHead: "abc", edited: [join(repo, "src", "new.ts"), "/elsewhere/x.ts"] }), changed);
    expect(changed).toHaveBeenCalledWith(repo, "abc");
    expect(files).toEqual(["src/b.ts", "src/new.ts"]);
    expect(await buildFiles(repo, contract(), changed)).toEqual([]);
  });

  it("asks once per repository, writes the record and marks the contract", async () => {
    const { files, store, repo } = setup();
    const confirm = vi.fn(async () => true);
    const src = tempDir();
    writeFileSync(join(src, "p.png"), "png");
    const mockup = (screen: string) => (screen === "layout-v2.html" ? { html: '<h1>Mock</h1><img src="files/p.png">', dir: src } : null);
    const deps = { contracts: store, files, cwd: repo, confirm, mockup, repoRoot: async () => repo, changed: async () => [], now: () => new Date("2026-12-03T00:00:00Z") };
    const path = await saveDecision(deps, "layout-v2.html");
    expect(path).toBe(join("docs", "decisions", "0001-layout-v2.md"));
    expect(confirm).toHaveBeenCalledWith(CONFIRM_TOOL, join(repo, "docs", "decisions"));
    expect(readdirSync(join(repo, "docs", "decisions")).sort()).toEqual(["0001-layout-v2", "0001-layout-v2.json", "0001-layout-v2.md"]);
    expect(readFileSync(join(repo, "docs", "decisions", "0001-layout-v2", "mockup.html"), "utf8")).toContain("Mock");
    expect(existsSync(join(repo, "docs", "decisions", "0001-layout-v2", "files", "p.png"))).toBe(true);
    const found = loadRecords(repo);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "json", id: "0001", record: { mockup: { path: "0001-layout-v2/mockup.html" }, code: { approvedHead: "0123456789abcdef" } } });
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

  it("supersedes the active record of the same topic after one card, and rewrites only its status", async () => {
    const { files, store, repo } = setup();
    const confirm = vi.fn(async (_tool: string, _detail: string) => true);
    const deps = { contracts: store, files, cwd: repo, confirm, repoRoot: async () => repo, changed: async () => [], now: () => new Date("2026-12-03T00:00:00Z") };
    await saveDecision(deps, "layout-v2.html");
    const dir = join(repo, "docs", "decisions");
    const firstMd = readFileSync(join(dir, "0001-layout-v2.md"), "utf8");
    // layout-v3 has the same topic (layout): saving it supersedes 0001.
    store.save(contract({ screen: "layout-v3.html" }));
    expect(supersedeTarget(repo, store.get("layout-v3.html")!)?.id).toBe("0001");
    await saveDecision(deps, "layout-v3.html");
    expect(confirm).toHaveBeenLastCalledWith(SUPERSEDE_TOOL, expect.stringContaining("0001 (layout, layout-v2.html)"));
    const old = JSON.parse(readFileSync(join(dir, "0001-layout-v2.json"), "utf8"));
    expect(old).toMatchObject({ status: "superseded", supersededBy: "0002" });
    expect(readFileSync(join(dir, "0001-layout-v2.md"), "utf8")).toBe(firstMd.replace("- **Status:** Approved", "- **Status:** Superseded by 0002"));
    expect(JSON.parse(readFileSync(join(dir, "0002-layout-v3.json"), "utf8"))).toMatchObject({ status: "active", supersedes: "0001" });
    expect(readFileSync(join(dir, "0002-layout-v3.md"), "utf8")).toContain("- **Supersedes:** 0001");
    // Declined: the new record is written, the older one stays active.
    store.save(contract({ screen: "layout-v4.html" }));
    confirm.mockImplementation(async (tool: string) => tool !== SUPERSEDE_TOOL);
    await saveDecision(deps, "layout-v4.html");
    expect(JSON.parse(readFileSync(join(dir, "0002-layout-v3.json"), "utf8")).status).toBe("active");
    expect(JSON.parse(readFileSync(join(dir, "0003-layout-v4.json"), "utf8")).supersedes).toBeUndefined();
  });

  it("supersedes the record Claude named, and refuses one that is missing or no longer active", async () => {
    const { files, store, repo } = setup();
    const deps = { contracts: store, files, cwd: repo, confirm: async () => true, repoRoot: async () => repo, changed: async () => [] };
    const dir = join(repo, "docs", "decisions");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "0001-legacy.md"), "# 0001. legacy\n\n- **Status:** Approved\n");
    store.save(contract({ screen: "other.html", supersedes: "0007" }));
    await expect(saveDecision(deps, "other.html")).rejects.toThrow(/0007 does not exist/);
    store.save(contract({ screen: "other.html", supersedes: "0001" }));
    await saveDecision(deps, "other.html");
    expect(readFileSync(join(dir, "0001-legacy.md"), "utf8")).toContain("- **Status:** Superseded by 0002");
    store.save(contract({ screen: "third.html", supersedes: "0002" }));
    await saveDecision(deps, "third.html");
    store.save(contract({ screen: "fourth.html", supersedes: "0002" }));
    await expect(saveDecision(deps, "fourth.html")).rejects.toThrow(/already superseded by 0003/);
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
    expect(readdirSync(join(repo, "docs", "decisions")).sort()).toEqual(["0001-layout-v2.json", "0001-layout-v2.md"]);
    expect(got.filter((m) => m.type === "contract").at(-1)).toMatchObject({ contract: { recorded: join("docs", "decisions", "0001-layout-v2.md") } });
    expect(JSON.stringify(got)).toContain("vc does not commit it");
    hub.handle(tab, { type: "save-decision", screen: "missing.html" });
    await new Promise((r) => setTimeout(r, 10));
    expect(got.at(-1)).toEqual({ type: "error", message: "There is no build contract for missing.html." });
  });
});

describe("changedSince", () => {
  it("counts the branch's own commits and uncommitted changes, not a branch merged in", async () => {
    const { execFileSync } = await import("node:child_process");
    const { changedSince } = await import("../../../src/server/util/git.js");
    const root = tempDir();
    const git = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    writeFileSync(join(root, "a.ts"), "1");
    git("add", "-A");
    git("commit", "-qm", "base");
    const agreed = git("rev-parse", "HEAD");
    git("checkout", "-qb", "other");
    writeFileSync(join(root, "theirs.ts"), "x");
    git("add", "-A");
    git("commit", "-qm", "theirs");
    git("checkout", "-q", "main");
    writeFileSync(join(root, "a.ts"), "2");
    git("commit", "-qam", "build");
    git("merge", "-q", "--no-edit", "other");
    writeFileSync(join(root, "b.ts"), "new");
    git("add", "b.ts");
    expect(await changedSince(root, agreed)).toEqual(["a.ts", "b.ts"]);
    expect(await changedSince(root, "nope")).toBeNull();
  });
});
