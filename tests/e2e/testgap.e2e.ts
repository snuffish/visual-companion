import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
import { tempDir } from "../server/helpers.js";
import { canRun, closeBrowser, frame, openApp, ROOT, type App } from "./harness.js";
import { BOXES, type Box, GAPS, GAPS_WHY, gapsPage, MAP_LANES, MAP_TOP, mapScreen, type Risk } from "./testgap-screens.js";

// /vc:testgap on the fixture repo, without a model: the test plays Claude's part as the skill's steps
// say (coverage JSON, churn from git, risk, then the map and gap screens in its markup), and checks
// that the user's skip comment and verdicts come back where the skill reads them and that nothing in
// the project changes. Whether Claude follows SKILL.md is a real-session check
// (docs/plans/real-session-checks-testgap.md). VC_SHOTS_DIR=<dir> also saves screenshots.

const FIXTURE = join(ROOT, "tests", "fixtures", "testgap-repo");
/** The root the checked-in coverage JSON was written under. */
const COVERAGE_ROOT = "/work/tiny-orders";
const DAY = 86_400_000;

/** git with a fixed author, committing `daysAgo` days before now. */
const git = (cwd: string, daysAgo: number, ...args: string[]) => {
  const date = new Date(Date.now() - daysAgo * DAY).toISOString();
  return execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
};

/** The fixture with six months of history: cart.js and discount.js churn, with bug fixes; format.js barely. */
function repo(): string {
  const dir = tempDir("vc-e2e-testgap-");
  cpSync(FIXTURE, dir, { recursive: true });
  git(dir, 0, "init", "-q");
  git(dir, 170, "add", ".");
  git(dir, 170, "commit", "-q", "-m", "orders: cart and discounts");
  const touch = (daysAgo: number, file: string, msg: string) => {
    appendFileSync(join(dir, file), `// ${msg}\n`);
    git(dir, daysAgo, "commit", "-q", "-am", msg);
  };
  touch(140, "src/orders/cart.js", "cart: coupons");
  touch(120, "src/orders/cart.js", "fix: coupon below zero");
  touch(100, "src/orders/discount.js", "fix: rounding in bulk discount");
  touch(80, "src/orders/discount.js", "discount: bulk tiers");
  touch(60, "src/orders/cart.js", "Fix removeItem keeping the quantity");
  touch(40, "src/shared/format.js", "format: cents");
  touch(20, "src/generated/schema.js", "regenerate schema");
  return dir;
}

/** Commits per file in the git log output of `--format=%h --name-only` (hash lines, then file lines). */
function perFile(log: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of log.split("\n").map((l) => l.trim())) {
    if (!line || /^[0-9a-f]{7,}$/.test(line)) continue;
    out.set(line, (out.get(line) ?? 0) + 1);
  }
  return out;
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

describe.skipIf(!canRun)("end to end: /vc:testgap on a fixture repo", () => {
  it("risk from coverage and churn; the map's skip comment and the gap verdicts come back; the record reads back; nothing changes", async () => {
    const cwd = repo();

    // Step 1: coverage, with absolute paths made relative; a source file missing from it is 0 % covered.
    const summary = JSON.parse(readFileSync(join(cwd, "coverage/coverage-summary.json"), "utf8")) as Record<string, { lines: { total: number; covered: number } }>;
    const final = JSON.parse(readFileSync(join(cwd, "coverage/coverage-final.json"), "utf8")) as Record<string, { fnMap: Record<string, { name: string; line: number }>; f: Record<string, number>; branchMap: Record<string, { type: string; line: number }>; b: Record<string, number[]> }>;
    const cover = new Map(Object.entries(summary).filter(([k]) => k !== "total").map(([k, v]) => [relative(COVERAGE_ROOT, k), v.lines]));
    const sources = git(cwd, 0, "ls-files", "src").trim().split("\n");
    expect(sources).toEqual(["src/generated/schema.js", "src/orders/cart.js", "src/orders/discount.js", "src/shared/format.js"]);
    // Churn and bug-fix churn over six months.
    const commits = perFile(git(cwd, 0, "log", "--since=6.months", "--format=%h", "--name-only", "--", "src"));
    const fixes = perFile(git(cwd, 0, "log", "--since=6.months", "--format=%h", "--name-only", "--grep=fix", "-i", "--", "src"));
    expect(Object.fromEntries(commits)).toEqual({ "src/orders/cart.js": 4, "src/orders/discount.js": 3, "src/shared/format.js": 2, "src/generated/schema.js": 2 });
    expect(Object.fromEntries(fixes)).toEqual({ "src/orders/cart.js": 2, "src/orders/discount.js": 1 });

    const rows = sources.map((path) => {
      const lines = cover.get(path);
      const pct = lines ? lines.covered / lines.total : 0;
      const c = commits.get(path) ?? 0;
      const fx = fixes.get(path) ?? 0;
      return { path, lines, c, fx, score: (c + fx) * (1 - pct) };
    });
    rows.sort((a, b) => b.score - a.score);
    expect(rows.map((r) => [r.path, Number(r.score.toFixed(1))])).toEqual([
      ["src/orders/cart.js", 4.8],
      ["src/orders/discount.js", 4],
      ["src/generated/schema.js", 2],
      ["src/shared/format.js", 0],
    ]);
    const max = rows[0]!.score;
    const risk = (s: number): Risk => (s >= (2 * max) / 3 ? "high" : s >= max / 3 ? "mid" : "low");
    const boxes: Box[] = rows.map((r) => ({
      id: `n-${r.path.split("/").pop()!.replace(/\.js$/, "")}`,
      lane: r.path.split("/")[1]!,
      path: r.path,
      covered: r.lines ? `${r.lines.covered} / ${r.lines.total} lines covered` : "no coverage",
      commits: r.c,
      fixes: r.fx,
      risk: risk(r.score),
      score: r.score,
    }));
    expect(boxes.map((b) => ({ ...b, score: Number(b.score.toFixed(1)) }))).toEqual(BOXES);

    app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const f = frame(page);

    // Step 2: the heat map. The user marks the generated file as skip.
    const map = hub.screens.show("testgap-src-map.html", mapScreen("src", MAP_LANES, boxes, MAP_TOP));
    await expect.poll(() => f.locator(".wf-lane[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["l-orders", "l-shared", "l-generated"]);
    expect(await f.locator(".wf-box[id]").evaluateAll((els) => els.map((e) => [e.id, e.className]))).toEqual([
      ["n-cart", "wf-box wf-risk-high"],
      ["n-discount", "wf-box wf-risk-high"],
      ["n-format", "wf-box wf-risk-low"],
      ["n-schema", "wf-box wf-risk-mid"],
    ]);
    expect(await f.locator("#n-discount").innerText()).toContain("no coverage");
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator("#n-schema").click();
    await f.locator(".vc-comment textarea").fill("Skip, generated");
    await page.getByRole("button", { name: /Comment/ }).click();
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "testgap-map.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r1 = await sent(map);
    // The comment names the box, or something inside it (`_shared/graph.md`).
    expect(r1.comments).toEqual([expect.objectContaining({ selector: expect.stringMatching(/^#n-schema\b/), note: "Skip, generated" })]);

    // Step 3: gap cards for the files left, in risk order; the untested functions and branch arms from the coverage JSON.
    const cartCov = final[`${COVERAGE_ROOT}/src/orders/cart.js`]!;
    const untestedFns = Object.entries(cartCov.fnMap).filter(([k]) => cartCov.f[k] === 0).map(([, fn]) => `<code>${fn.name}</code> (line ${fn.line})`);
    const untestedArms = Object.entries(cartCov.branchMap).filter(([k]) => cartCov.b[k]!.some((n) => n === 0)).map(([, br]) => `the ${br.type} on line ${br.line}`);
    expect([...untestedFns, ...untestedArms]).toEqual(GAPS[0]!.untested);
    const gaps = hub.screens.show("testgap-src-p1.html", gapsPage(1, 1, GAPS_WHY, GAPS));
    await expect.poll(() => f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["g1", "g2"]);
    await f.locator('[data-choice="g1-write"]').click();
    await f.locator('[data-choice="g2-later"]').click();
    await f.locator('textarea[name="g2-note"]').fill("Discounts are being rewritten next sprint");
    // The three verdicts sit side by side.
    expect((await f.locator("#g1 .options").boundingBox())!.height).toBeLessThan(120);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "testgap-gaps.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r2 = await sent(gaps);
    expect(r2.choices).toEqual(["g1-write", "g2-later"]);
    expect(r2.recommended).toEqual(["g1-write", "g2-write"]);
    expect(r2.fields).toMatchObject({ "g2-note": "Discounts are being rewritten next sprint" });

    // Step 4, and a later run's step 0: the record, read back by skill and slug.
    saveSkillRecord(files, {
      skill: "testgap",
      slug: "src",
      markdown: "# Test gaps in src\n\n## Asked\n\n- The area `src` (`testgap-src-map.html`)\n\n## Decided\n\n- **g1** `src/orders/cart.js`: Write (`testgap-src-p1.html`)\n\n## Open\n\n- **g2** `src/orders/discount.js`: Later, rewritten next sprint\n- `src/generated/schema.js`: skipped, generated\n",
    });
    expect(readSkillRecord(files, { skill: "testgap", slug: "src" })).toMatchObject({ found: true, file: "testgap-src.md" });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **testgap** `src`: `testgap-src.md`");
    // Nothing above changed the project.
    expect(git(cwd, 0, "status", "--porcelain")).toBe("");
  });
});
