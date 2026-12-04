import { cpSync, existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { why } from "../../src/server/decisions/why.js";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
import { tempDir } from "../server/helpers.js";
import { againScreen, GOAL, LANES, ROUTE_WHY, routeScreen, STOPS, stopsPage, taskScreen, tourCards, whoScreen } from "./onboard-screens.js";
import { canRun, closeBrowser, frame, openApp, ROOT, type App } from "./harness.js";

// /vc:onboard on the fixture repo, without a model: the test plays Claude's part as the skill's steps
// say (read the repo and its import graph, then each screen in its markup), and checks that the
// person's role, route order, verdicts and notes come back where the skill reads them, and that
// nothing in the project changes. Whether Claude follows SKILL.md is a real-session check
// (docs/plans/real-session-checks-onboard.md). VC_SHOTS_DIR=<dir> also saves screenshots.

const FIXTURE = join(ROOT, "tests", "fixtures", "onboard-repo");
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });

/** The fixture in a fresh repository with one commit. */
function repo(): string {
  const dir = tempDir("vc-e2e-onboard-");
  cpSync(FIXTURE, dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "tiny-shop");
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

describe.skipIf(!canRun)("end to end: /vc:onboard on a fixture repo", () => {
  it("who, route, stops, a confused stop again, first task; the record reads back and the project is untouched", async () => {
    const cwd = repo();

    // Step 2: the manifest's entry, and the import edges as /vc:explain step 0 takes them with rg.
    const manifest = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as { main: string; scripts: Record<string, string> };
    expect(manifest.scripts).toMatchObject({ start: "node src/server/main.js", test: "node tests/price.test.mjs" });
    expect(manifest.main).toBe("src/server/main.js");
    const edges = execFileSync("rg", ["-o", "--no-heading", "-r", "$1", `from ["'](\\.[^"']+)["']`, "src"], { cwd, encoding: "utf8" })
      .trim()
      .split("\n")
      .map((l) => l.split(":") as [string, string]);
    const dependents = (base: string) => new Set(edges.filter(([, to]) => to.endsWith(`/${base}`)).map(([from]) => from)).size;
    expect(dependents("price.js")).toBe(3);
    expect(dependents("cart-view.js")).toBe(1);
    // Step 4: the decision records behind a stop's files.
    const records = (await why(cwd, "src/web/cart-view.js", null)).records;
    expect(records.map((r) => [r.id, r.topic, r.picked])).toEqual([["0001", "cart-rows", ["One row per item, total below (b)"]]]);

    app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const f = frame(page);

    // Step 1: role and goal.
    const who = hub.screens.show("onboard-new-who.html", whoScreen(GOAL));
    await f.locator('[data-choice="role-frontend"]').click();
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "onboard-who.png") });
    await send(app);
    const r1 = await sent(who);
    expect(r1.choices).toEqual(["role-frontend"]);
    expect(r1.recommended).toEqual(["role-frontend"]);
    expect(r1.fields).toMatchObject({ goal: GOAL });

    // Step 3: the route. Lanes and stops carry their ids; the person moves s3 above s2, drops s4 by
    // comment and asks for one more stop.
    const route = hub.screens.show("onboard-frontend-cart-tax-route.html", routeScreen(LANES, STOPS, ROUTE_WHY));
    await expect.poll(() => f.locator(".wf-lane[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["l-server", "l-web", "l-shared"]);
    expect(await f.locator(".wf-stop[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["s4", "s1", "s2", "s3"]);
    await f.locator('[data-rank="route"] > [data-item="s3"]').focus();
    await f.locator('[data-rank="route"] > [data-item="s3"]').press("Alt+ArrowUp");
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator("#s4").click();
    await f.locator(".vc-comment textarea").fill("Drop this: I will not touch the server");
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator('textarea[name="add"]').fill("How the tests run");
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "onboard-route.png") });
    await send(app);
    const r2 = await sent(route);
    expect(r2.ranks).toEqual({ route: ["s1", "s3", "s2", "s4"] });
    expect(r2.comments).toEqual([expect.objectContaining({ selector: "#s4", note: "Drop this: I will not touch the server" })]);
    expect(r2.fields).toMatchObject({ add: "How the tests run" });

    // Step 4: the stops in route order, s4 dropped; s5 is the added one. No verdict is recommended,
    // and a card left unmarked (s5) stays unseen.
    const p1 = hub.screens.show(
      "onboard-frontend-cart-tax-p1.html",
      stopsPage(1, 1, "<code>s3</code>", tourCards((path) => readFileSync(join(cwd, path), "utf8"), records.map((r) => `${r.id} ${r.topic}: ${r.picked.join(", ")}`).join("; "))),
    );
    await expect.poll(() => f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["s1", "s3", "s2", "s5"]);
    expect(await f.locator("#s2").innerText()).toContain("0001 cart-rows");
    await f.locator('[data-choice="s1-got"]').click();
    await f.locator('[data-choice="s3-got"]').click();
    await f.locator('[data-choice="s2-confused"]').click();
    await f.locator('textarea[name="s2-note"]').fill("Where does the total come from?");
    // The two verdicts sit side by side.
    expect((await f.locator("#s1 .options").boundingBox())!.height).toBeLessThan(120);
    if (shotsDir) {
      await f.locator("#s2").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shotsDir, "onboard-stops.png") });
    }
    await send(app);
    const r3 = await sent(p1);
    expect(r3.choices).toEqual(["s1-got", "s3-got", "s2-confused"]);
    expect(r3.recommended).toEqual([]);
    expect(r3.fields).toMatchObject({ "s2-note": "Where does the total come from?", "s5-note": "" });

    // Step 5: s2 again, another way, with the same card id and verdicts.
    const again = hub.screens.show(
      "onboard-frontend-cart-tax-s2-v2.html",
      againScreen(2, "where the total comes from", "Where does the total come from?", ["GET /cart", "cartRoute", "cartTotal", "totalCents", "cartView"], "The view does not add anything up: the server's route sums the items with <code>cartTotal</code> and sends <code>totalCents</code>; <code>cartView</code> only formats it."),
    );
    await expect.poll(() => f.locator("#s2 .wf-flow span").count()).toBe(5);
    await f.locator('[data-choice="s2-got"]').click();
    await send(app);
    expect((await sent(again)).choices).toEqual(["s2-got"]);

    // Step 6: the first task; the ONBOARDING.md toggle is off unless the person turns it on.
    const task = hub.screens.show(
      "onboard-frontend-cart-tax-task.html",
      taskScreen(GOAL, ["<code>src/web/cart-view.js</code> (s2)", "<code>src/shared/price.js</code> (s3)"], "npm test", "Decision 0001 (cart-rows) owns the cart view: a tax line changes its layout."),
    );
    await f.locator('input[name="write-onboarding"]').waitFor();
    await send(app);
    expect((await sent(task)).fields).toMatchObject({ "write-onboarding": "false" });

    // Step 7, and a later run's step 0: the record, read back by skill and slug.
    const markdown = [
      "# Onboarding: frontend, cart tax",
      "",
      "## Asked",
      "",
      `- Role: frontend. Goal: ${GOAL} (\`onboard-new-who.html\`)`,
      "",
      "## Decided",
      "",
      "- Route (`onboard-frontend-cart-tax-route.html`): s1, s3, s2, s5; s4 dropped",
      "- **s1** Got it, **s3** Got it (`onboard-frontend-cart-tax-p1.html`)",
      "- **s2** Got it on the second try (`onboard-frontend-cart-tax-s2-v2.html`)",
      "",
      "## Open",
      "",
      "- **s5** unseen",
    ].join("\n");
    saveSkillRecord(files, { skill: "onboard", slug: "frontend-cart-tax", markdown });
    const back = readSkillRecord(files, { skill: "onboard", slug: "frontend-cart-tax" });
    expect(back).toMatchObject({ found: true, file: "onboard-frontend-cart-tax.md" });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **onboard** `frontend-cart-tax`: `onboard-frontend-cart-tax.md`");
    // Nothing above changed the project, and with the toggle off there is no ONBOARDING.md.
    expect(git(cwd, "status", "--porcelain")).toBe("");
    expect(existsSync(join(cwd, "ONBOARDING.md"))).toBe(false);
  });
});
