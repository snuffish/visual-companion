import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
import { tempDir } from "../server/helpers.js";
import { canRun, closeBrowser, frame, openApp, ROOT, type App } from "./harness.js";
import { CHECK, IDEAS, IDEAS_WHY, ideasScreen, PLAN_WHY, planScreen, tryBoard } from "./perf-screens.js";

// /vc:perf on the fixture app, without a model: the test plays Claude's part as the skill's steps say.
// It runs only the command the sent plan screen shows, draws the checked-in profile with the skill's own
// helper (flame.mjs), sends ideas with sliders, applies the one diff picked Try exactly as shown, and
// keeps the try board current with update_screen. Whether Claude follows SKILL.md is a real-session
// check (docs/plans/real-session-checks-perf.md). VC_SHOTS_DIR=<dir> also saves screenshots.

const FIXTURE = join(ROOT, "tests", "fixtures", "perf-app");
const FLAME = join(ROOT, "src", "plugin", "skills", "perf", "flame.mjs");
/** The root the checked-in profile's file URLs were rewritten to. */
const PROFILE_ROOT = "/work/sales-report";
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });

function repo(): string {
  const dir = tempDir("vc-e2e-perf-");
  cpSync(FIXTURE, dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "sales report");
  return dir;
}

/** The helper as the skill runs it: stdout is the screen, stderr one summary line. */
function helper(args: string[]): { html: string; summary: string } {
  const r = spawnSync(process.execPath, [FLAME, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`flame.mjs: ${r.stderr}`);
  return { html: r.stdout, summary: r.stderr };
}
/** The box id and share the helper gave a function, or null when it has no box. */
const box = (html: string, name: string) => {
  const m = new RegExp(`id="(f-\\d+)"[^>]*><span class="wf-fl">${name}(?: <small>[^<]*</small>)? <i>([\\d.]+) %</i>`).exec(html);
  return m ? { id: m[1]!, share: Number(m[2]) } : null;
};
const medianMs = (html: string) => Number(/(\d+) ms median wall time/.exec(html)![1]);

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

describe.skipIf(!canRun)("end to end: /vc:perf on a fixture app", () => {
  it("runs only the sent plan's command; the helper's flame screen, idea sliders and the try board come back; the tree holds only the approved diff", async () => {
    const cwd = repo();
    const profiles = tempDir("vc-e2e-perf-profiles-");
    const base = join(profiles, "base");
    const command = `node --cpu-prof --cpu-prof-dir=${base} report.js`;

    app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const sentText: string[] = [];
    hub.attachAgent({ sessionId: null, isClosed: false, send: (t: string) => void sentText.push(t), interrupt: async () => {}, close: () => {} } as never);
    const f = frame(page);

    // Step 1: the plan. The user approves it and lowers the runs to 2.
    const plan = hub.screens.show("perf-report-run.html", planScreen("npm run report", command, base, 3, PLAN_WHY));
    await expect.poll(() => f.locator("#run-cmd").innerText()).toContain(command);
    const shown = await f.locator("#run-cmd").innerText();
    await f.locator('[data-choice="run-go"]').click();
    await f.locator('input[name="runs"]').fill("2");
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "perf-run.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r1 = await sent(plan);
    expect(r1.choices).toEqual(["run-go"]);
    expect(r1.recommended).toEqual(["run-go"]);
    expect(r1.sliders).toMatchObject({ runs: 2 });

    // Step 2: exactly the loop shown, with the runs sent. The profiles land outside the repo.
    const loop = shown.replace(/seq 1 \d+/, `seq 1 ${r1.sliders!.runs}`);
    execFileSync("sh", ["-c", loop], { cwd, encoding: "utf8" });
    expect(readdirSync(base).filter((n) => n.endsWith(".cpuprofile"))).toHaveLength(2);
    expect(git(cwd, "status", "--porcelain")).toBe("");
    const baseline = helper([...readdirSync(base).map((n) => join(base, n)), "--own", cwd]);
    expect(baseline.html).toContain("2 profiles");
    expect(box(baseline.html, "slowKey")).not.toBeNull();

    // Step 3: the flame screen is the helper's output; the checked-in profile keeps its ids fixed.
    const flame = helper([join(cwd, "report.cpuprofile"), "--own", PROFILE_ROOT, "--title", "npm run report"]);
    const nBoxes = Number(/(\d+) boxes/.exec(flame.summary)![1]);
    expect(nBoxes).toBeLessThanOrEqual(400);
    const slow = box(flame.html, "slowKey")!;
    expect(slow).toMatchObject({ id: "f-6" });
    expect(box(flame.html, "\\(anonymous\\)(?= <small>report\\.js:12)")).toMatchObject({ id: "f-5" });
    const screen = hub.screens.show("perf-report-flame.html", flame.html);
    await expect.poll(() => f.locator('.wf-flame [id^="f-"]').count()).toBe(nBoxes);
    expect(await f.locator(".recommend").innerText()).toMatch(/start with .*slowKey/);
    expect(await f.locator("#f-6").getAttribute("class")).toBe("wf-f wf-own wf-hot");
    // The widest box is as wide as the profile, slowKey's as wide as its share of its caller.
    const all = (await f.locator("#f-0").boundingBox())!;
    expect(all.width).toBeGreaterThan(300);
    const gc = box(flame.html, "\\(garbage collector\\)")!;
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator(`#${gc.id} > .wf-fl`).click();
    await f.locator(".vc-comment textarea").fill("Expected: it is the rows we build");
    await page.getByRole("button", { name: /Comment/ }).click();
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "perf-flame.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r2 = await sent(screen);
    // The comment names the frame, or its label inside it.
    expect(r2.comments).toEqual([expect.objectContaining({ selector: expect.stringMatching(new RegExp(`^#${gc.id}\\b`)), note: "Expected: it is the rows we build" })]);

    // Step 4: idea cards with gain and cost sliders.
    const ideas = hub.screens.show("perf-report-ideas.html", ideasScreen(IDEAS_WHY, IDEAS, CHECK));
    await expect.poll(() => f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["i1", "i2"]);
    await f.locator('[data-choice="i1-try"]').click();
    await f.locator('[data-choice="i2-drop"]').click();
    await f.locator('textarea[name="i2-note"]').fill("The keys may get letters later");
    await f.locator('input[name="i1-cost"]').fill("2");
    expect((await f.locator("#i1 .options").boundingBox())!.height).toBeLessThan(120);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "perf-ideas.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r3 = await sent(ideas);
    expect(r3.choices).toEqual(["i1-try", "i2-drop"]);
    expect(r3.recommended).toEqual(["i1-try", "i2-later"]);
    expect(r3.sliders).toMatchObject({ "i1-gain": 5, "i1-cost": 2, "i2-gain": 2, "i2-cost": 2 });
    expect(r3.fields).toMatchObject({ "i2-note": "The keys may get letters later" });

    // Step 5: the board first, then the diff exactly as shown on the Try card, the same command, the board updated.
    const rows = [{ k: 1, title: "Build each sort key once", before: medianMs(baseline.html), after: null as number | null, check: "running" }];
    expect(await hub.screens.show("perf-report-try.html", tryBoard(rows, false), undefined, { wait: false })).toEqual({ status: "shown", file: "perf-report-try.html" });
    await expect.poll(() => f.locator("#row-i1").innerText()).toContain("running");
    execFileSync("git", ["-C", cwd, "apply", "-"], { input: `${IDEAS[0]!.diff}\n` });
    const tryDir = join(profiles, "try-i1");
    execFileSync("sh", ["-c", loop.replaceAll(base, tryDir)], { cwd, encoding: "utf8" });
    const after = helper([...readdirSync(tryDir).map((n) => join(tryDir, n)), "--own", cwd]);
    // slowKey no longer takes a large share: built 4 000 times, not once per comparison.
    expect(box(after.html, "slowKey")?.share ?? 0).toBeLessThan(slow.share / 2);
    rows[0] = { ...rows[0]!, after: medianMs(after.html), check: "✓ none defined" };
    expect(hub.screens.update("perf-report-try.html", tryBoard(rows, true)).ok).toBe(true);
    await expect.poll(() => f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["i1"]);
    await f.locator('[data-choice="i1-keep"]').click();
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "perf-try.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    await expect.poll(() => sentText.length).toBe(1);
    expect(sentText[0]).toContain("The user answered screen `perf-report-try.html`, which you showed with `wait: false`");
    expect(sentText[0]).toContain('"i1-keep"');

    // Only the approved diff is in the tree, uncommitted; no profile was written into the repo.
    expect(git(cwd, "status", "--porcelain")).toBe(" M report.js\n");
    expect(git(cwd, "diff", "--stat")).toContain("report.js | 3 ++-");

    // Step 6, and a later run's step 0: the record, read back by skill and slug.
    saveSkillRecord(files, {
      skill: "perf",
      slug: "report",
      markdown: `# Perf: npm run report\n\n## Asked\n\n- \`${command}\`, 2 runs (\`perf-report-run.html\`)\n\n## Decided\n\n- **i1** Build each sort key once: Try, kept; ${rows[0]!.before} ms → ${rows[0]!.after} ms\n- **i2** Compare with <: Drop, the keys may get letters later\n\n## Open\n\n- Nothing\n`,
    });
    expect(readSkillRecord(files, { skill: "perf", slug: "report" })).toMatchObject({ found: true, file: "perf-report.md" });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **perf** `report`: `perf-report.md`");
  });
});
