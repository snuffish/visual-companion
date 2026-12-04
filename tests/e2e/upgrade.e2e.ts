import { cpSync, readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
import { tempDir } from "../server/helpers.js";
import { batches, boardScreen, CARD_INFO, cmp, overviewScreen, packages, packagesPage, PARAM_USE, planScreen, REVERT, WILDCARD_USE, type Outdated } from "./upgrade-screens.js";
import { canRun, closeBrowser, frame, openApp, ROOT, type App } from "./harness.js";

// /vc:upgrade on the fixture repo, without a model and without the network: the test plays Claude's
// part as the skill's steps say, with a canned `npm outdated --json` and canned release notes in place
// of `npm outdated` and `gh api`. It goes through the overview, the package cards and the plan screen,
// then the run board up to a red check, and checks that the picks, notes and the board's commands come
// back where the skill reads them. No install runs: the board's states are canned, and the project is
// untouched at the end. Whether Claude follows SKILL.md is a real-session check
// (docs/plans/real-session-checks-upgrade.md). VC_SHOTS_DIR=<dir> also saves screenshots.

const FIXTURE = join(ROOT, "tests", "fixtures", "upgrade-repo");
const CANNED = join(FIXTURE, "canned");
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });

/** The fixture, without the canned command outputs, in a fresh repository with one commit. */
function repo(): string {
  const dir = tempDir("vc-e2e-upgrade-");
  cpSync(FIXTURE, dir, { recursive: true, filter: (src) => !src.startsWith(CANNED) });
  git(dir, "init", "-q");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "tiny-api");
  return dir;
}

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const shotsDir = process.env.VC_SHOTS_DIR;
const sent = async (p: Promise<ScreenOutcome>) => {
  const o = await p;
  if (o.status !== "sent") throw new Error(`screen ${o.status}`);
  return o.result;
};
const send = (a: App) => a.page.getByRole("button", { name: "Send to Claude" }).click();

describe.skipIf(!canRun)("end to end: /vc:upgrade on a fixture repo", () => {
  it("overview, package cards, the plan screen and the run board; the board runs only the plan's commands, the record reads back, the project is untouched", async () => {
    const cwd = repo();
    const manifest = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as { scripts: Record<string, string>; devDependencies: Record<string, string> };

    // Step 1: the canned `npm outdated --json`, sorted into cards by name.
    const outdated = JSON.parse(readFileSync(join(CANNED, "npm-outdated.json"), "utf8")) as Outdated;
    const pkgs = packages(outdated, manifest.devDependencies);
    expect(pkgs.map((p) => [p.k, p.name, p.bump, p.dev])).toEqual([
      [1, "dotenv", "patch", false],
      [2, "express", "major", false],
      [3, "typescript", "minor", true],
      [4, "zod", "minor", false],
    ]);
    // The major's release notes between current and latest (canned `gh api …/releases`), and the
    // files and lines that use what they break, with the skill's own `rg` commands.
    const express = pkgs[1]!;
    const releases = JSON.parse(readFileSync(join(CANNED, "express-releases.json"), "utf8")) as { tag_name: string; body: string }[];
    const inRange = releases.filter((r) => cmp(r.tag_name.slice(1), express.from) > 0 && cmp(r.tag_name.slice(1), express.to) <= 0);
    expect(inRange.map((r) => r.tag_name)).toEqual(["v5.1.0", "v5.0.0", "v4.21.2"]);
    expect(inRange.find((r) => r.tag_name === "v5.0.0")!.body).toContain("req.param(name)");
    // rg exits 1 when nothing matches.
    const rg = (...args: string[]) => {
      const r = spawnSync("rg", args, { cwd, encoding: "utf8" });
      if (r.status !== 0 && r.status !== 1) throw new Error(r.stderr);
      return r.stdout.trim().split("\n").filter(Boolean);
    };
    // `rg -n` lines as a card shows them: file:line, then the code without its indent.
    const use = (l: string) => l.replace(/^([^:]+:\d+:)\s*/, "$1 ");
    const importers = (pkg: string) => rg("-l", String.raw`(from|import|require\()\s*["']${pkg}["'/]`, "src");
    for (const p of pkgs) expect(importers(p.name), p.name).toEqual(CARD_INFO[p.name]!.importers);
    const paramUse = rg("-n", "--no-heading", String.raw`req\.param\(`, "src").map(use);
    const wildcardUse = rg("-n", "--no-heading", String.raw`["'][^"']*/\*["']`, "src").map(use);
    expect(paramUse).toEqual([PARAM_USE]);
    expect(wildcardUse).toEqual([WILDCARD_USE]);
    const checks = ["test", "typecheck"].filter((s) => s in manifest.scripts).map((s) => (s === "test" ? "npm test" : `npm run ${s}`));
    expect(checks).toEqual(["npm test"]);

    app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const f = frame(page);

    // Step 2: the overview, plain send.
    const overview = hub.screens.show("upgrade-plan-overview.html", overviewScreen(pkgs));
    await expect.poll(() => f.locator(".wf-count[id]").evaluateAll((els) => els.map((e) => [e.id, (e as unknown as { innerText: string }).innerText.replace(/\s+/g, " ")]))).toEqual([
      ["c-patch", "1 patch"],
      ["c-minor", "2 minor, 1 dev"],
      ["c-major", "1 major"],
    ]);
    await send(app);
    await sent(overview);

    // Step 3: one card per package. The person batches the small bumps, upgrades express alone and
    // pins typescript with a reason.
    const p1 = hub.screens.show("upgrade-plan-p1.html", packagesPage(1, 1, pkgs.map((p) => [p, CARD_INFO[p.name]!])));
    await expect.poll(() => f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["u1", "u2", "u3", "u4"]);
    expect(await f.locator("#u2").innerText()).toContain(PARAM_USE);
    await f.locator('[data-choice="u1-batch"]').click();
    await f.locator('[data-choice="u2-upgrade"]').click();
    await f.locator('[data-choice="u3-pin"]').click();
    await f.locator('textarea[name="u3-note"]').fill("Wait for the editor plugin to support 5.6");
    await f.locator('[data-choice="u4-batch"]').click();
    // The four verdicts sit side by side.
    const tops = await f.locator("#u1 .option").evaluateAll((els) => els.map((e) => Math.round((e as unknown as { getBoundingClientRect(): { top: number } }).getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    if (shotsDir) {
      await f.locator("#u2").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shotsDir, "upgrade-packages.png") });
    }
    await send(app);
    const r3 = await sent(p1);
    expect(r3.choices).toEqual(["u1-batch", "u2-upgrade", "u3-pin", "u4-batch"]);
    expect(r3.recommended).toEqual(["u1-batch", "u2-upgrade", "u3-batch", "u4-batch"]);
    expect(r3.fields).toMatchObject({ "u3-note": "Wait for the editor plugin to support 5.6" });

    // Step 4: the plan from the picks. typescript is pinned, so no command names it.
    const bs = batches(pkgs, r3.choices);
    expect(bs.map((b) => b.command)).toEqual(["npm install dotenv@16.4.5 zod@3.23.8", "npm install express@5.1.0"]);
    expect(git(cwd, "status", "--porcelain", "--", "package.json", "package-lock.json")).toBe("");
    const plan = hub.screens.show("upgrade-plan-run.html", planScreen(bs, checks));
    await expect.poll(() => f.locator(".wf-batch[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["b1", "b2"]);
    const shown = await f.locator(".wf-cmd").allInnerTexts();
    expect(shown).toEqual(bs.map((b) => b.command));
    expect(await f.locator("#b2").innerText()).toContain(REVERT);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "upgrade-plan.png") });
    await send(app);
    await sent(plan);

    // Step 5: the board, `wait: false`, kept current with update_screen. b1 goes green, b2's test goes
    // red; the board stops there and asks. Its commands are the plan's, word for word.
    const chat: string[] = [];
    hub.attachAgent({ sessionId: null, isClosed: false, send: (t: string) => void chat.push(t), interrupt: async () => {}, close: () => {} } as never);
    expect(await hub.screens.show("upgrade-plan-board.html", boardScreen(bs, [{ state: "running" }, { state: "waiting" }]), undefined, { wait: false })).toEqual({
      status: "shown",
      file: "upgrade-plan-board.html",
    });
    await expect.poll(() => f.locator(".wf-cmd").allInnerTexts()).toEqual(shown);
    expect(hub.screens.update("upgrade-plan-board.html", boardScreen(bs, [{ state: "ok", checks: [{ name: "npm test", ok: true }] }, { state: "running" }])).ok).toBe(true);
    await expect.poll(() => f.locator("#b1 h3").innerText()).toContain("✓");
    // What `npm test` prints for the fixture on express 5.1.0 (from a real run, trimmed).
    const failure = ["not ok 1 - the routes load", "  error: 'Missing parameter name at index 8: /files/*; visit https://git.new/pathToRegexpError for info'", "  name: 'TypeError'"].join("\n");
    expect(hub.screens.update("upgrade-plan-board.html", boardScreen(bs, [{ state: "ok", checks: [{ name: "npm test", ok: true }] }, { state: "red", checks: [{ name: "npm test", ok: false, output: failure }] }])).ok).toBe(true);
    await expect.poll(() => f.locator("#b2 .wf-out").innerText()).toContain("Missing parameter name");
    expect(await f.locator(".wf-cmd").allInnerTexts()).toEqual(shown);
    await f.locator('[data-choice="run-revert"]').click();
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "upgrade-board.png") });
    await send(app);
    await expect.poll(() => chat.length).toBe(1);
    expect(chat[0]).toContain("The user answered screen `upgrade-plan-board.html`, which you showed with `wait: false`");
    expect(chat[0]).toContain('"run-revert"');

    // Step 6, and a later run's step 0: the record, read back by skill and slug.
    const markdown = [
      "# Upgrade plan",
      "",
      "## Asked",
      "",
      "- All outdated dependencies (`upgrade-plan-overview.html`)",
      "",
      "## Decided",
      "",
      "- **u1** dotenv 16.4.1 → 16.4.5, Batch, b1: ✓ (`upgrade-plan-p1.html`, `upgrade-plan-run.html`)",
      "- **u2** express 4.19.2 → 5.1.0, Upgrade, b2: reverted, npm test red (`upgrade-plan-board.html`)",
      "- **u3** typescript 5.4.5, Pin, latest seen 5.6.3: Wait for the editor plugin to support 5.6",
      "- **u4** zod 3.22.4 → 3.23.8, Batch, b1: ✓",
      "",
      "## Open",
      "",
      "- express 5: req.param() and the /files/* wildcard in src/app.js",
    ].join("\n");
    saveSkillRecord(files, { skill: "upgrade", slug: "plan", markdown });
    expect(readSkillRecord(files, { skill: "upgrade", slug: "plan" })).toMatchObject({ found: true, file: "upgrade-plan.md" });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **upgrade** `plan`: `upgrade-plan.md`");
    // Nothing above installed anything or changed the project.
    expect(git(cwd, "status", "--porcelain")).toBe("");
  });
});
