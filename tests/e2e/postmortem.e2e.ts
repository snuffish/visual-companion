import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
import { tempDir } from "../server/helpers.js";
import { ACTIONS, ACTIONS_REC, actionsScreen, CAUSES_REC, causesScreen, FACTORS, INCIDENT, LOG_EVENTS, PASTED_LOG, TITLE, timelineEvents, timelineScreen } from "./postmortem-screens.js";
import { canRun, closeBrowser, frame, openApp, type App } from "./harness.js";

// /vc:postmortem on a fixture incident, without a model: the test plays Claude's part as the skill's
// steps say (read-only git commands around the window, the pasted log, then each screen in its
// markup), and checks that a timeline edit in place, a missing event, a "this caused that" arrow,
// the factor weights and verdicts, and the actions' owners come back where the skill reads them; that
// the screens name no person; and that nothing in the project changes. Whether Claude follows
// SKILL.md is a real-session check (docs/plans/real-session-checks-postmortem.md).
// VC_SHOTS_DIR=<dir> also saves screenshots.

/** Every git call in UTC, with a fixed committer, so dates read back as written. */
const git = (cwd: string, args: string[], date?: string) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    encoding: "utf8",
    env: { ...process.env, TZ: "UTC", ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) },
  });

/** A small checkout service: a good commit, the bad one (a price cache) deployed, then its revert deployed. */
function repo(): string {
  const dir = tempDir("vc-e2e-postmortem-");
  git(dir, ["init", "-q"]);
  const write = (body: string) => writeFileSync(join(dir, "checkout.js"), body);
  write(`export function charge(cart, prices) {\n  return cart.reduce((sum, i) => sum + prices.get(i.sku) * i.qty, 0);\n}\n`);
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "checkout: charge from the price list"], "2026-11-19T10:00:00Z");
  write(
    `const cache = new Map();\nexport function charge(cart, prices) {\n  return cart.reduce((sum, i) => {\n    if (!cache.has(i.sku)) { cache.set(i.sku, prices.get(i.sku)); setTimeout(() => cache.delete(i.sku), 600_000); }\n    return sum + cache.get(i.sku) * i.qty;\n  }, 0);\n}\n`,
  );
  git(dir, ["commit", "-q", "-am", "checkout: cache prices for 10 minutes"], "2026-11-20T14:02:00Z");
  git(dir, ["tag", "-a", "deploy-2026-11-20.1", "-m", "deploy"], "2026-11-20T14:05:00Z");
  git(dir, ["revert", "--no-edit", "HEAD"], "2026-11-20T14:28:00Z");
  git(dir, ["tag", "-a", "deploy-2026-11-20.2", "-m", "deploy"], "2026-11-20T14:31:00Z");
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

describe.skipIf(!canRun)("end to end: /vc:postmortem on a fixture incident", () => {
  it("timeline edited in place, a cause arrow, weights and verdicts, owned actions; blameless screens, the record reads back, the project is untouched", async () => {
    const cwd = repo();

    // Step 1: the read-only commands of SKILL.md step 1, for a window of 14:09 to 14:36. No author in either format.
    const hhmm = (iso: string) => iso.slice(11, 16);
    const log = git(cwd, ["log", "--since=2026-11-20T13:09:00Z", "--until=2026-11-20T14:36:00Z", "--date=iso-strict", "--format=%h %cd %s"]).trim().split("\n").map((l) => l.split(" "));
    expect(log.map(([, at, ...s]) => `${hhmm(at!)} ${s.join(" ")}`)).toEqual(['14:28 Revert "checkout: cache prices for 10 minutes"', "14:02 checkout: cache prices for 10 minutes"]);
    const [revertSha, badSha] = log.map(([sha]) => sha!) as [string, string];
    const tags = git(cwd, ["for-each-ref", "--sort=creatordate", "--format=%(creatordate:iso-strict) %(refname:short) %(*objectname:short)", "refs/tags"]).trim().split("\n").map((l) => l.split(" "));
    expect(tags.map(([at, tag, sha]) => `${hhmm(at!)} ${tag} ${sha}`)).toEqual([`14:05 deploy-2026-11-20.1 ${badSha}`, `14:31 deploy-2026-11-20.2 ${revertSha}`]);
    // The pasted log's times are the log rows' times.
    expect(PASTED_LOG.split("\n").map((l) => l.slice(11, 16))).toEqual(["14:09", "14:09", "14:11", "14:14", "14:36"]);
    expect(LOG_EVENTS.map((e) => e.time)).toEqual(["14:09", "14:11", "14:14", "14:36"]);
    const events = timelineEvents({ badSha, revertSha, tag1: "deploy-2026-11-20.1", tag2: "deploy-2026-11-20.2" });

    app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const f = frame(page);

    // Step 2: the timeline. The alert went out at 14:12, not 14:11: corrected in place. One event is missing.
    const timeline = hub.screens.show(`postmortem-${INCIDENT}-timeline.html`, timelineScreen(TITLE, events));
    await expect.poll(() => f.locator(".wf-row[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"]);
    expect(await f.locator("#t1").innerText()).toContain(badSha);
    await page.getByRole("button", { name: "✏ Edit", exact: true }).click();
    await f.locator("#t4-time").click();
    await page.keyboard.press("End");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("2");
    await page.keyboard.press("Enter");
    await expect.poll(() => page.locator(".sfoot").first().innerText()).toContain("1 edit");
    await f.locator("body").press("Escape");
    await f.locator('textarea[name="missing"]').fill("14:20 Support reported customers charged the old price");
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "postmortem-timeline.png") });
    await send(app);
    const r1 = await sent(timeline);
    expect(r1.edits).toEqual([expect.objectContaining({ selector: "#t4-time", before: "14:11", after: "14:12" })]);
    expect(r1.fields).toMatchObject({ missing: "14:20 Support reported customers charged the old price" });

    // Step 3: causes. Events the factors rest on, above the factor cards; the user draws t1 → f1.
    const causeEvents = events.filter((e) => [1, 3, 4, 6, 7].includes(e.k)).map((e) => (e.k === 4 ? { ...e, time: "14:12" } : e));
    const causes = hub.screens.show(`postmortem-${INCIDENT}-causes.html`, causesScreen(TITLE, causeEvents, FACTORS, CAUSES_REC));
    await expect.poll(() => f.locator("[id^=t].wf-event").evaluateAll((els) => els.map((e) => e.id))).toEqual(["t1", "t3", "t4", "t6", "t7"]);
    expect(await f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["f1", "f2", "f3"]);
    await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
    await page.getByRole("radio", { name: "↗ Arrow", exact: true }).click();
    const from = (await f.locator("#t1").boundingBox())!;
    const to = (await f.locator("#f1 > h3.wf-title").boundingBox())!;
    await page.mouse.move(from.x + from.width - 12, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => page.locator(".sfoot").first().innerText()).toContain("1 drawing");
    await f.locator(".vc-box-note textarea").fill("this commit brought the cache");
    await page.getByRole("button", { name: /Drawing/ }).click();
    await f.locator('[data-choice="f1-root"]').click();
    await f.locator('[data-choice="f2-contributing"]').click();
    await f.locator('[data-choice="f3-notfactor"]').click();
    await f.locator('textarea[name="f3-note"]').fill("4 minutes in the queue is normal");
    await f.locator('input[name="f2-weight"]').fill("4");
    if (shotsDir) {
      await f.locator("#l-events").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shotsDir, "postmortem-causes.png") });
    }
    await send(app);
    const r2 = await sent(causes);
    const [mark] = r2.drawings!;
    expect(mark).toMatchObject({ kind: "mark", note: "this commit brought the cache" });
    expect(mark!.arrows).toHaveLength(1);
    expect(mark!.arrows![0]!.fromElement).toMatch(/^#t1\b/);
    expect(mark!.arrows![0]!.toElement).toMatch(/^#f1\b/);
    expect(r2.choices).toEqual(["f1-root", "f2-contributing", "f3-notfactor"]);
    expect(r2.recommended).toEqual(["f1-root", "f2-contributing", "f3-contributing"]);
    expect(r2.sliders).toEqual({ "f1-weight": 5, "f2-weight": 4, "f3-weight": 2 });
    expect(r2.fields).toMatchObject({ "f3-note": "4 minutes in the queue is normal" });

    // Step 4: actions for the factors left in (f3 is out, so a3 goes); owners and due dates on the kept ones.
    const actions = hub.screens.show(`postmortem-${INCIDENT}-actions.html`, actionsScreen(TITLE, ACTIONS, ACTIONS_REC));
    await expect.poll(() => f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["a1", "a2", "a3"]);
    await f.locator('[data-choice="a1-do"]').click();
    await f.locator('input[name="a1-owner"]').fill("Checkout team");
    await f.locator('input[name="a1-due"]').fill("2026-12-11");
    await f.locator('[data-choice="a2-change"]').click();
    await f.locator('textarea[name="a2-note"]').fill("Alert on 3 mismatches in a minute, not the first");
    await f.locator('input[name="a2-owner"]').fill("SRE on-call rotation");
    await f.locator('[data-choice="a3-drop"]').click();
    expect((await f.locator("#a1 .options").boundingBox())!.height).toBeLessThan(120);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "postmortem-actions.png") });
    await send(app);
    const r3 = await sent(actions);
    expect(r3.choices).toEqual(["a1-do", "a2-change", "a3-drop"]);
    expect(r3.fields).toMatchObject({ "a1-owner": "Checkout team", "a1-due": "2026-12-11", "a2-owner": "SRE on-call rotation", "a2-due": "", "a2-note": "Alert on 3 mismatches in a minute, not the first" });

    // Blameless: the pasted log names who acknowledged the page; no screen does, and none names a commit's author.
    const screens = readdirSync(files.content).filter((n) => n.startsWith(`postmortem-${INCIDENT}-`));
    expect(screens.sort()).toEqual([`postmortem-${INCIDENT}-actions.html`, `postmortem-${INCIDENT}-causes.html`, `postmortem-${INCIDENT}-timeline.html`]);
    for (const n of screens) expect(readFileSync(join(files.content, n), "utf8")).not.toMatch(/dana|t@example\.invalid/);

    // Step 5, and a later run's step 0: the record, read back by skill and slug.
    const markdown = [
      `# Postmortem: ${TITLE}`,
      "",
      "## Asked",
      "",
      "- Incident `checkout-prices`, 2026-11-20 14:02–14:36 UTC; the pasted checkout log",
      "",
      "## Decided",
      "",
      `- Summary: a price cache (\`${badSha}\`) charged stale prices for 34 minutes; reverted (\`${revertSha}\`) and deployed at 14:31.`,
      "- Timeline (`postmortem-checkout-prices-timeline.html`): t1 to t8, t4 at 14:12 (edited), t9 14:20 support reports added",
      "- Causes (`postmortem-checkout-prices-causes.html`): t1 → f1. **f1** Root (5), **f2** Contributing (4); f3 not a factor: 4 minutes in the queue is normal",
      "- Actions (`postmortem-checkout-prices-actions.html`): **a1** Do, Checkout team, 2026-12-11; **a2** Change: alert on 3 mismatches in a minute, SRE on-call rotation; a3 dropped",
      "",
      "## Open",
      "",
      "- **a2** has no due date",
    ].join("\n");
    saveSkillRecord(files, { skill: "postmortem", slug: INCIDENT, markdown });
    expect(readSkillRecord(files, { skill: "postmortem", slug: INCIDENT })).toMatchObject({ found: true, file: `postmortem-${INCIDENT}.md` });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain(`- **postmortem** \`${INCIDENT}\`: \`postmortem-${INCIDENT}.md\``);
    // Nothing above changed the project: the log stays in the session folder, not the repo.
    expect(git(cwd, ["status", "--porcelain", "--ignored"])).toBe("");
  });
});
