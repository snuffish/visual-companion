import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { DecisionRecord } from "../../src/server/decisions/records.js";
import { tempDir } from "../server/helpers.js";
import { canRun, closeBrowser, openApp, type App } from "./harness.js";
import { fixtureApp, type FixtureApp } from "./fixture-app.js";

let app: App | null = null;
let fx: FixtureApp | null = null;
afterEach(async () => {
  await app?.close();
  await fx?.close();
  app = null;
  fx = null;
});
afterAll(closeBrowser);

/** A repository whose record 0001 built the fixture app's Save button (by file) and its #go button (by selector). */
function repo(): string {
  const root = tempDir("vc-e2e-why-");
  const dir = join(root, "docs", "decisions");
  mkdirSync(join(dir, "0001-settings-actions"), { recursive: true });
  const record: DecisionRecord = {
    schema: 1,
    id: "0001",
    topic: "settings-actions",
    status: "active",
    date: "2026-12-04",
    session: null,
    mockup: { screen: "settings-actions.html", contractVersion: 1, path: "0001-settings-actions/mockup.html" },
    pick: { choices: ["b"], labels: { b: "Solid red" }, recommended: ["b"], followedRecommendation: true, fields: { confidence: "low" } },
    rows: [
      { id: "save", region: "Card", label: "Save changes", look: "red, filled", content: "", lines: 1, replaces: "", selector: ".save" },
      { id: "go", region: "Card", label: "Go to settings", look: "plain", content: "", lines: 1, replaces: "", selector: "#go" },
    ],
    compare: null,
    code: { agreedHead: null, approvedHead: null, files: ["src/components/SaveButton.tsx"] },
  };
  writeFileSync(join(dir, "0001-settings-actions.json"), JSON.stringify(record));
  writeFileSync(join(dir, "0001-settings-actions.md"), "# 0001. settings-actions\n\nPicked Solid red.\n");
  writeFileSync(join(dir, "0001-settings-actions", "mockup.html"), "<p>mockup</p>");
  return root;
}

const live = (a: App) => a.page.frameLocator("iframe.live-frame");

describe.skipIf(!canRun)("end to end: why is this here? (D7)", () => {
  it("Pick shows the record behind an element, by its source hint or by selector; the record opens in Decisions", async () => {
    const root = repo();
    fx = await fixtureApp();
    app = await openApp({ context: { cwd: root, forkOf: null, sessionId: null }, repoRoot: async () => root });
    const { hub, page } = app;
    await hub.live.open(fx.url, "user");
    await page.locator("body").press("l");
    const f = live(app);
    await f.locator("h1").waitFor();
    await page.getByRole("button", { name: /Pick/ }).click();
    // The Save button carries a source hint: the record owns that file.
    await f.locator(".save").click();
    const cards = page.locator(".live-why");
    await expect.poll(() => cards.first().textContent()).toContain("Decision 0001 · settings-actions");
    expect(await cards.first().textContent()).toContain("Picked Solid red (b) · followed the recommendation (confidence low) · mockup");
    // #go has no hint: the frame matches its selector against the record's rows.
    await f.locator("#go").click({ modifiers: ["Shift"] });
    await expect.poll(() => cards.count()).toBe(2);
    await expect.poll(() => cards.nth(1).textContent()).toContain("Go to settings");
    // The heading has a hint to a file no record owns.
    await f.locator("h1").click({ modifiers: ["Shift"] });
    await expect.poll(() => cards.nth(2).textContent()).toBe("No active decision record lists src/pages/Home.tsx.");
    await cards.first().getByRole("button", { name: /Decision 0001/ }).click();
    const dialog = page.locator(".history");
    await expect.poll(() => dialog.getByRole("tab", { name: "Decisions" }).getAttribute("aria-selected")).toBe("true");
    await expect.poll(() => dialog.textContent()).toContain("Picked Solid red.");
  });
});
