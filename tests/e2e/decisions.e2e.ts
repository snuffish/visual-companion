import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { DecisionRecord } from "../../src/server/decisions/records.js";
import { saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import { tempDir } from "../server/helpers.js";
import { canRun, closeBrowser, openApp, type App } from "./harness.js";

// The History panel's Decisions tab and the contract chip's "supersedes", in a real browser.
// VC_SHOTS_DIR=<dir> also saves screenshots of both, to look at after a UI change.

const rec = (id: string, over: Partial<DecisionRecord> = {}): DecisionRecord => ({
  schema: 1,
  id,
  topic: "settings",
  status: "active",
  date: "2026-12-04",
  session: null,
  mockup: { screen: `settings-v${Number(id)}.html`, contractVersion: 1, path: null },
  pick: { choices: ["b"], labels: { b: "Icon toolbar" }, fields: {} },
  rows: [],
  compare: null,
  code: { agreedHead: null, approvedHead: null, files: ["src/settings/Settings.tsx", "src/settings/settings.css"] },
  ...over,
});

const MOCKUP = `<style>.wf-bar{display:flex;gap:12px;align-items:center;padding:14px 18px;background:#1d1d1f;color:#fff;font:15px system-ui}.wf-bar button{margin-left:auto;background:#0a84ff;color:#fff;border:0;border-radius:6px;padding:6px 14px}</style>
<div class="wf-bar"><b id="title">Settings</b><button id="save">Save</button></div>
<div class="section"><h2>Profile</h2><p class="subtitle">Name, photo and the e-mail people see.</p></div>`;

function repo(): string {
  const root = tempDir("vc-e2e-records-");
  const dir = join(root, "docs", "decisions");
  mkdirSync(join(dir, "0003-settings-v3"), { recursive: true });
  writeFileSync(join(dir, "0001-history-directions.md"), "# 0001. history-directions-v4\n\n- **Status:** Approved\n");
  writeFileSync(join(dir, "0002-settings-v2.json"), JSON.stringify(rec("0002", { status: "superseded", supersededBy: "0003" })));
  writeFileSync(join(dir, "0002-settings-v2.md"), "# 0002. settings-v2\n\n- **Status:** Superseded by 0003\n");
  writeFileSync(join(dir, "0003-settings-v3.json"), JSON.stringify(rec("0003", { supersedes: "0002", mockup: { screen: "settings-v3.html", contractVersion: 2, path: "0003-settings-v3/mockup.html" } })));
  writeFileSync(
    join(dir, "0003-settings-v3.md"),
    "# 0003. settings-v3\n\n- **Status:** Approved\n- **Date:** 2026-12-04\n- **Topic:** `settings`\n- **Supersedes:** 0002\n\n## Decision\n\n- **Picked:** Icon toolbar (`b`)\n\n> Icons read faster than the text links.\n\n## What was built\n\n| Region | Label | Look |\n| --- | --- | --- |\n| Bar | Save | dark, filled |\n",
  );
  writeFileSync(join(dir, "0003-settings-v3", "mockup.html"), MOCKUP);
  return root;
}

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const shotsDir = process.env.VC_SHOTS_DIR;

describe.skipIf(!canRun)("end to end: decision records in the app", () => {
  it("the chip names the record a save supersedes", async () => {
    const r = repo();
    app = await openApp({ context: { cwd: r, forkOf: null, sessionId: null }, repoRoot: async () => r });
    const { hub, page } = app;
    await new Promise((res) => setTimeout(res, 50));
    hub.contracts.save({ screen: "settings-v4.html", version: 1, state: "approved", reminded: false, file: "contract-settings-v4-1.html", rows: [], updatedAt: Date.now() });
    await expect.poll(() => page.locator(".contract-chip").innerText()).toContain("supersedes 0003");
    const chip = page.locator(".contract-chip");
    const box = (await chip.boundingBox())!;
    // One line: the chip must not wrap in the top bar.
    expect(box.height).toBeLessThan(30);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "chip-supersedes.png"), clip: { x: Math.max(0, box.x - 300), y: 0, width: Math.min(1280, box.width + 320), height: 44 } });
  });

  it("History, Decisions: lists the records, opens one with its mockup, and follows supersede links", async () => {
    const r = repo();
    app = await openApp({ context: { cwd: r, forkOf: null, sessionId: null }, repoRoot: async () => r });
    const { page } = app;
    await page.getByRole("button", { name: /History/ }).click();
    await page.getByRole("tab", { name: "Decisions" }).click();
    await expect.poll(() => page.locator(".history-item[data-record-id]").count()).toBe(3);
    expect(await page.locator(".history-item[data-record-id]").allInnerTexts()).toEqual([
      expect.stringContaining("0003. settings-v3"),
      expect.stringContaining("0002. settings-v2"),
      expect.stringContaining("0001. history-directions-v4"),
    ]);
    // The newest opens on its own: its mockup in a frame, its Markdown below.
    const mock = page.frameLocator("iframe.record-mockup");
    await expect.poll(() => mock.locator("#save").innerText()).toBe("Save");
    await expect.poll(() => page.locator(".record-md").innerText()).toContain("Icons read faster");
    // The copy is read-only: no screen runtime, so no Send bar or pick handlers.
    expect(await mock.locator("script").count()).toBeLessThanOrEqual(1);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "history-decisions.png") });
    await page.locator(".record-links").getByRole("button", { name: "0002", exact: true }).click();
    await expect.poll(() => page.locator(".record-links").innerText()).toContain("Replaced by");
    await expect.poll(() => page.locator(".record-body").innerText()).toContain("no mockup copy");
    await page.getByLabel("Filter decision records").fill("settings.css");
    await expect.poll(() => page.locator(".history-item[data-record-id]").count()).toBe(2);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "history-decisions-superseded.png") });
  });

  it("History, Decisions: lists this session's skill records under the repository's and opens one", async () => {
    const r = repo();
    app = await openApp({ context: { cwd: r, forkOf: null, sessionId: null }, repoRoot: async () => r });
    const { page, files } = app;
    saveSkillRecord(files, { skill: "triage", slug: "42", markdown: "# Triage of PR 42\n\n## Asked\n\nTriage the review threads of PR 42.\n\n## Decided\n\n- **t1** Fix: posted (`triage-42-p1.html`)\n- **t3** Reply only: posted\n\n## Open\n\n- **c2** deferred (`triage-42-p1.html`)\n" }, null, Date.parse("2026-12-04T10:20:00Z"));
    saveSkillRecord(files, { skill: "explain", slug: "server", markdown: "# Refactor plan: src/server\n\n1. Move `caps.ts` to `session/`.\n" }, null, Date.parse("2026-12-04T11:05:00Z"));
    await page.getByRole("button", { name: /History/ }).click();
    await page.getByRole("tab", { name: "Decisions" }).click();
    await expect.poll(() => page.locator('.history-item[data-record-id^="skill:"]').count()).toBe(2);
    expect(await page.locator('.history-item[data-record-id^="skill:"]').allInnerTexts()).toEqual([expect.stringContaining("explain-server.md"), expect.stringContaining("triage-42.md")]);
    await page.locator('.history-item[data-record-id="skill:triage/42"]').click();
    await expect.poll(() => page.locator(".record-md").innerText()).toContain("deferred");
    expect(await page.locator(".history-preview-head").innerText()).toContain("a session note, not in the repository");
    // The badge stays on one line beside the title.
    const item = (await page.locator('.history-item[data-record-id="skill:triage/42"]').boundingBox())!;
    expect(item.height).toBeLessThan(60);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "history-skill-records.png") });
  });
});
