import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
import { tempDir } from "../server/helpers.js";
import { evidenceScreen, HYPOTHESES } from "./debug-screens.js";
import { canRun, closeBrowser, frame, openApp, ROOT, type App } from "./harness.js";

// /vc:debug on the fixture bug, without a model: the test plays Claude's part as the skill's steps
// say (read-only commands, then the evidence and hypotheses screens in its markup), and checks that
// the user's corrections come back where the skill reads them. Whether Claude follows SKILL.md is
// a real-session check (docs/plans/implementation_plan-vc-phase-e1.md, E1.4).
// VC_SHOTS_DIR=<dir> also saves screenshots of both screens.

const FIXTURE = join(ROOT, "tests", "fixtures", "debug-bug");
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });

/** The fixture in a fresh repository with two commits, the second one bringing the bug. */
function repo(): string {
  const dir = tempDir("vc-e2e-debug-");
  git(dir, "init", "-q");
  copyFileSync(join(FIXTURE, "cart.test.mjs"), join(dir, "cart.test.mjs"));
  const buggy = readFileSync(join(FIXTURE, "cart.js"), "utf8");
  execFileSync("sh", ["-c", `cat > cart.js`], { cwd: dir, input: buggy.replace("items.length - 1", "items.length") });
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "cart: total()");
  copyFileSync(join(FIXTURE, "cart.js"), join(dir, "cart.js"));
  git(dir, "commit", "-q", "-am", "cart: skip the trailing summary row");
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

describe.skipIf(!canRun)("end to end: /vc:debug on a fixture bug", () => {
  it("evidence screen: facts from read-only commands, a correction and a new fact come back; then hypotheses, record and resume", async () => {
    const cwd = repo();
    // Step 1's read-only commands: the failing test as it is, and the recent commits on the file.
    const run = spawnSync(process.execPath, ["cart.test.mjs"], { cwd, encoding: "utf8" });
    expect(run.status).not.toBe(0);
    const error = run.stderr.split("\n").filter((l) => /AssertionError|!==/.test(l)).join("\n");
    expect(error).toContain("0 !== 10");
    const commits = git(cwd, "log", "-n", "10", "--format=%h %s", "--", "cart.js").trim();
    const source = readFileSync(join(cwd, "cart.js"), "utf8").split("\n").slice(1, 5).join("\n");
    expect(git(cwd, "status", "--porcelain")).toBe("");

    app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const evidence = hub.screens.show(
      "debug-cart-total-evidence.html",
      evidenceScreen({ symptom: "The cart total is too low: the last item is not counted.", repro: "node cart.test.mjs", error, commits, source }),
    );
    const f = frame(page);
    await expect.poll(() => f.locator(".wf-fact[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    expect(await f.locator("#e4").innerText()).toContain("skip the trailing summary row");
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator("#e2").click();
    await f.locator(".vc-comment textarea").fill("Not only the test: the app shows it on a one-item cart too");
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator('textarea[name="facts"]').fill("It started after the summary-row change");
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "debug-evidence.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r1 = await sent(evidence);
    expect(r1.fields).toMatchObject({ facts: "It started after the summary-row change" });
    expect(r1.comments).toEqual([expect.objectContaining({ selector: "#e2", note: "Not only the test: the app shows it on a one-item cart too" })]);

    // Step 2: one card per hypothesis; each verdict names its card, the sliders carry the scores.
    const hyp = hub.screens.show("debug-cart-total-hypotheses.html", HYPOTHESES);
    await expect.poll(() => f.locator(".wf-card[id]").count()).toBe(3);
    await f.locator('[data-choice="h1-probe"]').click();
    await f.locator('[data-choice="h2-ruleout"]').click();
    await f.locator('textarea[name="h2-note"]').fill("e3 is 0, not a string");
    await f.locator('input[name="h3-likelihood"]').fill("2");
    // The badge row stays on one line: three verdicts side by side.
    const opts = (await f.locator("#h1 .options").boundingBox())!;
    expect(opts.height).toBeLessThan(120);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "debug-hypotheses.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r2 = await sent(hyp);
    expect(r2.choices).toEqual(["h1-probe", "h2-ruleout"]);
    expect(r2.recommended).toEqual(["h1-probe"]);
    expect(r2.confidence).toBe("high");
    expect(r2.sliders).toMatchObject({ "h1-likelihood": 5, "h1-cost": 1, "h3-likelihood": 2 });
    expect(r2.fields).toMatchObject({ "h2-note": "e3 is 0, not a string" });

    // Step 6 and a later run's step 0: the record, read back by skill and slug.
    saveSkillRecord(files, { skill: "debug", slug: "cart-total", markdown: "# Debug: cart total\n\n## Open\n\n- h3 not sure\n\n## Decided\n\n- h2 ruled out: e3 is 0, not a string (`debug-cart-total-hypotheses.html`)\n" });
    expect(readSkillRecord(files, { skill: "debug", slug: "cart-total" })).toMatchObject({ found: true, file: "debug-cart-total.md" });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **debug** `cart-total`: `debug-cart-total.md`");
    // Nothing above changed the project.
    expect(git(cwd, "status", "--porcelain")).toBe("");
  });
});
