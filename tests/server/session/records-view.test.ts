import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AppServer } from "../../../src/server/http/http.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { listRecords } from "../../../src/server/cli/decisions.js";
import type { DecisionRecord } from "../../../src/server/decisions/records.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { saveSkillRecord } from "../../../src/server/decisions/skill-records.js";
import { tempDir } from "../helpers.js";

const CAP = "c".repeat(32);

const rec = (id: string, over: Partial<DecisionRecord> = {}): DecisionRecord => ({
  schema: 1,
  id,
  topic: "settings",
  status: "active",
  date: "2026-12-04",
  session: null,
  mockup: { screen: "settings.html", contractVersion: 1, path: null },
  pick: { choices: ["b"], labels: { b: "Icons" }, fields: {} },
  rows: [],
  compare: null,
  code: { agreedHead: null, approvedHead: null, files: ["src/settings.tsx"] },
  ...over,
});

function repo() {
  const root = tempDir();
  const dir = join(root, "docs", "decisions");
  mkdirSync(join(dir, "0002-settings-v2", "files"), { recursive: true });
  writeFileSync(join(dir, "0001-old.md"), "# 0001. old\n\n- **Status:** Approved\n");
  writeFileSync(join(dir, "0002-settings-v2.json"), JSON.stringify(rec("0002", { status: "superseded", supersededBy: "0003", mockup: { screen: "settings-v2.html", contractVersion: 1, path: "0002-settings-v2/mockup.html" } })));
  writeFileSync(join(dir, "0002-settings-v2.md"), "# 0002. settings-v2\n\n- **Status:** Superseded by 0003\n");
  writeFileSync(join(dir, "0002-settings-v2", "mockup.html"), '<h1 id="t">Settings</h1><img src="files/p.png">');
  writeFileSync(join(dir, "0002-settings-v2", "files", "p.png"), "png");
  writeFileSync(join(dir, "0003-settings-v3.json"), JSON.stringify(rec("0003", { supersedes: "0002", mockup: { screen: "settings-v3.html", contractVersion: 1, path: null } })));
  writeFileSync(join(dir, "0003-settings-v3.md"), "# 0003. settings-v3\n");
  return root;
}

let server: AppServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

async function setup() {
  const root = tempDir();
  const runtime = join(root, "runtime-dist");
  mkdirSync(runtime, { recursive: true });
  writeFileSync(join(runtime, "runtime.js"), "window.vcRuntime=1");
  writeFileSync(join(runtime, "frame.css"), "body{color:red}");
  const r = repo();
  const files = new SessionFiles(root, "app");
  const hub = new Hub({ files, context: { cwd: r, forkOf: null, sessionId: null }, screenUrl: (id) => server!.screenUrl(id), headSha: async () => null, repoRoot: async () => r });
  server = new AppServer({ hub, screenCap: CAP, webDist: join(root, "web"), runtimeDist: runtime });
  await server.listen(0);
  const got: ServerMsg[] = [];
  const tab: Client = { send: (m) => got.push(m) };
  hub.connect(tab);
  return { hub, tab, got, repo: r, files };
}

const tick = () => new Promise((r) => setTimeout(r, 20));

describe("server/records-view.ts: the Decisions tab", () => {
  it("lists records newest first, opens one with its Markdown, and serves its mockup copy read-only", async () => {
    const { hub, tab, got } = await setup();
    hub.handle(tab, { type: "list-records" });
    await tick();
    const list = got.find((m): m is Extract<ServerMsg, { type: "records" }> => m.type === "records")!;
    expect(list.records.map((r) => [r.id, r.status])).toEqual([
      ["0003", "active"],
      ["0002", "superseded"],
      ["0001", "legacy"],
    ]);
    expect(list.records[1]).toMatchObject({ supersededBy: "0003", pick: "Icons", hasMockup: true, files: ["src/settings.tsx"] });
    hub.handle(tab, { type: "open-record", id: "0002" });
    await tick();
    const open = got.find((m): m is Extract<ServerMsg, { type: "record" }> => m.type === "record")!;
    expect(open.md).toContain("Superseded by 0003");
    expect(open.mockupUrl).toBe(server!.screenUrl("record-0002"));
    const page = await fetch(open.mockupUrl!);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('<h1 id="t">Settings</h1>');
    expect(html).toContain("body{color:red}");
    // Read-only: the runtime that makes screens answerable is not in it.
    expect(html).not.toContain("vcRuntime");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors");
    expect((await fetch(new URL("files/p.png", open.mockupUrl!))).status).toBe(200);
    expect((await fetch(new URL("files/nope.png", open.mockupUrl!))).status).toBe(404);
    expect((await fetch(server!.screenUrl("record-0003"))).status).toBe(404);
    expect((await fetch(`${server!.screenOrigin}/cap/${"k".repeat(32)}/record-0002/`)).status).toBe(403);
    hub.handle(tab, { type: "open-record", id: "0003" });
    await tick();
    expect(got.at(-1)).toMatchObject({ type: "record", id: "0003", mockupUrl: null });
    hub.handle(tab, { type: "open-record", id: "../x" });
    await tick();
    expect(got.at(-1)).toMatchObject({ type: "error" });
  });

  it("lists this session's skill records beside the repository's, and opens one by its skill id", async () => {
    const { hub, tab, got, files } = await setup();
    saveSkillRecord(files, { skill: "triage", slug: "42", markdown: "# Triage 42\n\n- t1: posted" }, null, 1_000);
    saveSkillRecord(files, { skill: "explain", slug: "server", markdown: "# Refactor" }, null, 2_000);
    hub.handle(tab, { type: "list-records" });
    await tick();
    const list = got.find((m): m is Extract<ServerMsg, { type: "records" }> => m.type === "records")!;
    expect(list.records).toHaveLength(3);
    expect(list.skillRecords).toEqual([
      { id: "skill:explain/server", skill: "explain", slug: "server", file: "explain-server.md", saved: "1970-01-01T00:00:02.000Z" },
      { id: "skill:triage/42", skill: "triage", slug: "42", file: "triage-42.md", saved: "1970-01-01T00:00:01.000Z" },
    ]);
    hub.handle(tab, { type: "open-record", id: "skill:triage/42" });
    await tick();
    expect(got.at(-1)).toEqual({ type: "record", id: "skill:triage/42", md: "# Triage 42\n\n- t1: posted\n", mockupUrl: null });
    hub.handle(tab, { type: "open-record", id: "skill:triage/43" });
    await tick();
    expect(got.at(-1)).toMatchObject({ type: "error" });
    hub.handle(tab, { type: "open-record", id: "skill:../x/42" });
    await tick();
    expect(got.at(-1)).toMatchObject({ type: "error" });
  });

  it("the chip names the record an approved contract would supersede, until it is saved", async () => {
    const { hub, got } = await setup();
    hub.contracts.save({ screen: "settings-v4.html", version: 1, state: "approved", reminded: false, file: "c.html", rows: [], updatedAt: 1 });
    // The repository is looked up when the build is approved; the chip then says what a save supersedes.
    await tick();
    expect(got.filter((m) => m.type === "contract").at(-1)).toMatchObject({ contract: { supersedes: "0003" } });
    hub.contracts.save({ ...hub.contracts.get("settings-v4.html")!, recorded: "docs/decisions/0004-x.md" });
    expect((got.filter((m) => m.type === "contract").at(-1) as { contract: { supersedes?: string } }).contract.supersedes).toBeUndefined();
    hub.contracts.save({ screen: "other.html", version: 1, state: "approved", reminded: false, file: "c.html", rows: [], updatedAt: 2 });
    expect((got.filter((m) => m.type === "contract").at(-1) as { contract: { supersedes?: string } }).contract.supersedes).toBeUndefined();
  });

  it("vc decisions --records lists them with status, pick and files", () => {
    const text = listRecords(repo());
    expect(text).toContain("0003  settings  active  2026-12-04");
    expect(text).toContain("      picked Icons; supersedes 0002");
    expect(text).toContain("0002  settings  superseded by 0003");
    expect(text).toContain("0001  0001. old  legacy, not checked");
    expect(listRecords(tempDir())).toContain("No decision records");
  });
});
