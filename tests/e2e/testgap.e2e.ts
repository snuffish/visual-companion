import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
import { tempDir } from "../server/helpers.js";
import { canRun, closeBrowser, frame, openApp, ROOT, type App } from "./harness.js";
import { AREA, FILES, GAPS, GAPS_WHY, gapsPage, LANES, MAP_NOTE, MAP_WHY, mapScreen, risk } from "./testgap-screens.js";

// /vc:testgap on the fixture repo, without a model: the test plays Claude's part as the skill's steps
// say (read the coverage JSON and run its churn, fixes and import-edge commands, then each screen in
// its markup), and checks that the numbers on the map are what those commands give, that comments on
// boxes and verdicts on gaps come back where the skill reads them, and that nothing in the project
// changes. Whether Claude follows SKILL.md is a real-session check
// (docs/plans/real-session-checks-testgap.md). VC_SHOTS_DIR=<dir> also saves screenshots.

const FIXTURE = join(ROOT, "tests", "fixtures", "testgap-repo");
const DAY = 24 * 60 * 60 * 1000;

/**
 * The history the e2e builds: each step commits the first `n` lines of a fixture file, so the
 * working tree ends as the fixture and `--numstat` counts the lines each step added. Day 400 is
 * outside the six-month window; the rest is inside it.
 */
const HISTORY: { daysAgo: number; msg: string; files: Record<string, number> }[] = [
  { daysAgo: 400, msg: "Start tiny-billing", files: { "src/billing/format.js": 5, "src/billing/invoice.js": 8, "src/billing/tax.js": 7, "src/auth/session.js": 4, "src/auth/token.js": 7 } },
  { daysAgo: 150, msg: "invoice: discount codes", files: { "src/billing/invoice.js": 13 } },
  { daysAgo: 140, msg: "token: verify", files: { "src/auth/token.js": 14 } },
  { daysAgo: 120, msg: "session: expiry", files: { "src/auth/session.js": 10 } },
  { daysAgo: 100, msg: "Fix: an unknown discount code throws", files: { "src/billing/invoice.js": 16 } },
  { daysAgo: 90, msg: "tax: reverse charge", files: { "src/billing/tax.js": 9 } },
  { daysAgo: 70, msg: "session: fix refresh after expiry", files: { "src/auth/session.js": 14 } },
  { daysAgo: 50, msg: "invoice: credit notes", files: { "src/billing/invoice.js": 19 } },
  { daysAgo: 40, msg: "tax: fix reverse charge inside Sweden", files: { "src/billing/tax.js": 12 } },
  { daysAgo: 30, msg: "invoice: fix credit note on an unpaid invoice", files: { "src/billing/invoice.js": 21 } },
  { daysAgo: 20, msg: "Regenerate schema from invoice.yaml", files: { "src/generated/schema.js": 18 } },
  { daysAgo: 5, msg: "invoice: render", files: { "src/billing/invoice.js": 25 } },
];

const git = (cwd: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8", env: { ...process.env, ...env } });

/** The fixture with HISTORY as its commits; the tests, manifest and coverage output come with the first. */
function repo(): string {
  const dir = tempDir("vc-e2e-testgap-");
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "node_modules/\ncoverage/\n");
  git(dir, ["init", "-q"]);
  for (const step of HISTORY) {
    for (const [path, n] of Object.entries(step.files)) {
      const lines = readFileSync(join(FIXTURE, path), "utf8").split("\n").slice(0, n);
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), `${lines.join("\n")}\n`);
    }
    const date = new Date(Date.now() - step.daysAgo * DAY).toISOString();
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", step.msg], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  }
  return dir;
}

/** Sum `git log --numstat` lines (added, deleted, path) per path. */
function churn(out: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of out.split("\n").filter(Boolean)) {
    const [a, d, path] = l.split("\t") as [string, string, string];
    m.set(path, (m.get(path) ?? 0) + (Number(a) || 0) + (Number(d) || 0));
  }
  return m;
}
/** Count paths in `git log --name-only --format=` output. */
function count(out: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of out.split("\n").filter(Boolean)) m.set(p, (m.get(p) ?? 0) + 1);
  return m;
}

type Summary = Record<string, { lines: { total: number; covered: number; pct: number } }>;
type Final = Record<string, { path: string; fnMap: Record<string, { name: string; loc: { start: { line: number } } }>; f: Record<string, number>; branchMap: Record<string, { type: string; loc: { start: { line: number } } }>; b: Record<string, number[]> }>;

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

describe.skipIf(!canRun)("end to end: /vc:testgap on a fixture repo", () => {
  it("data from the skill's commands, heat map with comments, gap cards with verdicts; the record reads back and the project is untouched", async () => {
    const cwd = repo();
    expect(readFileSync(join(cwd, "src/billing/invoice.js"), "utf8")).toBe(readFileSync(join(FIXTURE, "src/billing/invoice.js"), "utf8"));

    // Step 1, coverage: the repo defines `npm run coverage`, and its JSON is newer than the last commit
    // under the area, so the skill reads it and runs nothing.
    const manifest = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(manifest.scripts.coverage).toContain("--coverage.reporter=json-summary");
    const lastCommit = Number(git(cwd, ["log", "-1", "--format=%ct", "--", AREA]).trim());
    expect(statSync(join(cwd, "coverage/coverage-summary.json")).mtimeMs / 1000).toBeGreaterThan(lastCommit);
    const summary = JSON.parse(readFileSync(join(cwd, "coverage/coverage-summary.json"), "utf8")) as Summary;
    const final = JSON.parse(readFileSync(join(cwd, "coverage/coverage-final.json"), "utf8")) as Final;

    // Churn, commits and fixes in six months, with the skill's commands.
    const lines = churn(git(cwd, ["log", "--since=6.months", "--numstat", "--format=", "--", AREA]));
    const commits = count(git(cwd, ["log", "--since=6.months", "--format=", "--name-only", "--", AREA]));
    const fixes = count(git(cwd, ["log", "--since=6.months", "-i", "--grep=fix", "--format=", "--name-only", "--", AREA]));
    // The files under the area, and their dependents from the rg import edges of _shared/graph.md.
    const tracked = git(cwd, ["ls-files", AREA]).trim().split("\n");
    expect(tracked.sort()).toEqual(FILES.map((f) => f.path).sort());
    const edges = execFileSync("rg", ["-o", "--no-heading", "-r", "$1", `from ["'](\\.[^"']+)["']`, AREA], { cwd, encoding: "utf8" })
      .trim()
      .split("\n")
      .map((l) => l.split(":") as [string, string]);
    expect(edges.filter(([, to]) => to === "./tax.js").map(([from]) => from)).toEqual(["src/billing/invoice.js"]);

    // The map's numbers are what the commands give.
    for (const f of FILES) {
      const cov = summary[f.path]!.lines;
      expect({ path: f.path, covered: cov.covered, total: cov.total, commits: commits.get(f.path) ?? 0, churn: lines.get(f.path) ?? 0, fixes: fixes.get(f.path) ?? 0 }).toEqual({
        path: f.path,
        covered: f.covered,
        total: f.total,
        commits: f.commits,
        churn: f.churn,
        fixes: f.fixes,
      });
      // Risk from covered/total is the same as from the summary's rounded pct.
      expect(risk(f)).toBeCloseTo(f.churn * (1 - cov.pct / 100), 1);
    }
    expect(readFileSync(join(cwd, "src/generated/schema.js"), "utf8")).toMatch(/^\/\/ Generated .* Do not edit\./);
    expect([...FILES].sort((a, b) => risk(b) - risk(a)).map((f) => f.id)).toEqual(["n-schema", "n-invoice", "n-session", "n-tax", "n-format", "n-token"]);

    // Step 3's untested code, from coverage-final.json: functions with f = 0, branches with a 0.
    const untested = (path: string) => {
      const c = final[path]!;
      return {
        fns: Object.keys(c.fnMap).filter((i) => c.f[i] === 0).map((i) => `${c.fnMap[i]!.name}:${c.fnMap[i]!.loc.start.line}`),
        branches: [...new Set(Object.keys(c.branchMap).filter((i) => c.b[i]!.includes(0)).map((i) => c.branchMap[i]!.loc.start.line))],
      };
    };
    expect(untested("src/billing/tax.js")).toEqual({ fns: ["reverseCharge:9"], branches: [5, 10] });
    expect(untested("src/billing/invoice.js").fns).toEqual(["applyDiscount:10", "creditNote:17", "renderInvoice:22", "(anonymous_4):23"]);
    expect(untested("src/auth/session.js").fns).toEqual(["startSession:3", "isExpired:7", "refresh:11"]);
    for (const g of GAPS) for (const fn of untested(g.file.path).fns.filter((n) => !n.startsWith("("))) expect(g.untested.join(" ")).toContain(fn.split(":")[0]);
    // The sketches copy the repo's test style: vitest, tests/<name>.test.js.
    expect(readFileSync(join(cwd, "tests/invoice.test.js"), "utf8")).toContain('from "vitest"');
    expect(GAPS.map((g) => g.testFile.split(" ")[0])).toEqual(["tests/tax.test.js", "tests/invoice.test.js", "tests/session.test.js"]);

    app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const f = frame(page);

    // Step 2: the heat map. Lanes and boxes carry their ids; risk-0 files fold into one box per lane.
    const since = new Date(Date.now() - 182 * DAY).toISOString().slice(0, 10);
    const map = hub.screens.show("testgap-src-map.html", mapScreen(AREA, LANES, FILES, since, MAP_WHY, MAP_NOTE));
    await expect.poll(() => f.locator(".wf-lane[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["l-billing", "l-auth", "l-generated"]);
    expect(await f.locator(".wf-box[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["n-invoice", "n-tax", "n-session", "n-schema"]);
    expect(await f.locator(".wf-more[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["n-billing-more", "n-auth-more"]);
    expect(await f.locator("#n-invoice").innerText()).toContain("3 / 11 lines covered (27%)");
    expect(await f.locator("#n-invoice").innerText()).toContain("5 commits, 17 lines changed, 2 fixes");
    // The riskiest box is the darkest.
    const light = (id: string) => f.locator(`#${id}`).evaluate((el) => Number(/(\d+)%\)$/.exec(el.getAttribute("style")!)![1]));
    expect(await light("n-schema")).toBeLessThan(await light("n-invoice"));
    expect(await light("n-invoice")).toBeLessThan(await light("n-tax"));
    // Skip the generated file, and say tax matters.
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator("#n-schema").click();
    await f.locator(".vc-comment textarea").fill("Skip: generated");
    await f.locator("#n-tax").click();
    await f.locator(".vc-comment textarea").last().fill("This matters: wrong VAT is a legal problem");
    await page.getByRole("button", { name: /Comment/ }).click();
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "testgap-map.png") });
    await send(app);
    const r1 = await sent(map);
    expect(r1.comments).toEqual([
      expect.objectContaining({ selector: "#n-schema", note: "Skip: generated" }),
      expect.objectContaining({ selector: "#n-tax", note: "This matters: wrong VAT is a legal problem" }),
    ]);

    // Step 3: the gaps, tax.js first as the comment asked, schema.js left out. Write is recommended
    // on each (the top five); the person writes two and keeps one for later.
    const p1 = hub.screens.show("testgap-src-p1.html", gapsPage(1, 1, GAPS_WHY, GAPS));
    await expect.poll(() => f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["g1", "g2", "g3"]);
    expect(await f.locator("#g1").innerText()).toContain("src/billing/tax.js");
    expect(await f.locator("#g1 pre").innerText()).toContain('reverseCharge(1000, { vatId: "DE1", region: "de" })');
    await f.locator('[data-choice="g1-write"]').click();
    await f.locator('[data-choice="g2-write"]').click();
    await f.locator('textarea[name="g2-note"]').fill("Discounts first; render can wait");
    await f.locator('[data-choice="g3-later"]').click();
    // The three verdicts sit side by side.
    expect((await f.locator("#g1 .options").boundingBox())!.height).toBeLessThan(120);
    if (shotsDir) {
      await f.locator("#g2").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shotsDir, "testgap-gaps.png") });
    }
    await send(app);
    const r2 = await sent(p1);
    expect(r2.choices).toEqual(["g1-write", "g2-write", "g3-later"]);
    expect(r2.recommended).toEqual(["g1-write", "g2-write", "g3-write"]);
    expect(r2.fields).toMatchObject({ "g2-note": "Discounts first; render can wait", "g1-note": "", "g3-note": "" });

    // Step 4, and a later run's step 0: the record, read back by skill and slug.
    const markdown = [
      "# Test gaps: src",
      "",
      "## Asked",
      "",
      `- Area \`src\`; coverage from \`coverage/coverage-summary.json\` and \`coverage-final.json\` (\`npm run coverage\`, newer than the last commit); changes since ${since} (\`testgap-src-map.html\`)`,
      "",
      "## Decided",
      "",
      "- Skipped on the map: `src/generated/schema.js` (generated)",
      "- **g1** `src/billing/tax.js`: Write, in `tests/tax.test.js` (`testgap-src-p1.html`)",
      "- **g2** `src/billing/invoice.js`: Write, discounts first, in `tests/invoice.test.js`",
      "",
      "## Open",
      "",
      "- **g3** `src/auth/session.js`: Later",
    ].join("\n");
    saveSkillRecord(files, { skill: "testgap", slug: "src", markdown });
    const back = readSkillRecord(files, { skill: "testgap", slug: "src" });
    expect(back).toMatchObject({ found: true, file: "testgap-src.md" });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **testgap** `src`: `testgap-src.md`");
    // Nothing above changed the project: no test written, no coverage rerun.
    expect(git(cwd, ["status", "--porcelain"])).toBe("");
    expect(git(cwd, ["ls-files", "tests"]).trim().split("\n")).toEqual(["tests/format.test.js", "tests/invoice.test.js", "tests/token.test.js"]);
  });
});
