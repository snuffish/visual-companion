import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { submitContract } from "../../src/server/decisions/contract.js";
import { pendingMix } from "../../src/server/decisions/mix-gate.js";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import { readResultsLog } from "../../src/server/decisions/decisions.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
import { tempDir } from "../server/helpers.js";
import { AGREED, atPort, CHANGE, type Check, checkBoard, CHECKS, DESIGN_WHY, designScreen, DESIGNS, ENDPOINTS, endpointsScreen, FIRST_RUN, LABELS, optionsScreen, passed, RESOURCE, ROWS, START } from "./api-screens.js";
import { canRun, closeBrowser, frame, openApp, ROOT, type App } from "./harness.js";

// /vc:api on the fixture app, without a model: the test plays Claude's part as the skill's steps say
// (read the OpenAPI file and the callers, then the endpoints, designs and design screens in its markup,
// the contract as rows of method, path, shapes and status codes, the build, and the check board fed by
// curl to 127.0.0.1), and checks that the user's comment, mix, contract notes and ✗ verdicts come back
// where the skill reads them. Whether Claude follows SKILL.md is a real-session check
// (docs/plans/real-session-checks-api.md). VC_SHOTS_DIR=<dir> also saves screenshots.

const FIXTURE = join(ROOT, "tests", "fixtures", "api-app");
const BUILD = join(ROOT, "tests", "fixtures", "api-build", "server.mjs");
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });

/** The fixture in a fresh repository with one commit. */
function repo(): string {
  const dir = tempDir("vc-e2e-api-");
  cpSync(FIXTURE, dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "tiny-orders-api");
  return dir;
}

type OpenApi = { paths: Record<string, Record<string, { parameters?: { name: string }[]; requestBody?: unknown; responses: Record<string, unknown> }>> };

/** The API as the design screen's start command runs it; resolves with its base URL. */
function startApi(cwd: string): Promise<{ base: string; proc: ChildProcess }> {
  const [env, ...cmd] = START.split(" ");
  const [k, v] = env!.split("=");
  const proc = spawn(cmd[0]!, cmd.slice(1), { cwd, env: { ...process.env, [k!]: v }, detached: true, stdio: ["ignore", "pipe", "inherit"] });
  running.push(proc);
  return new Promise((resolve, reject) => {
    let out = "";
    proc.stdout!.on("data", (d: Buffer) => {
      out += d.toString();
      const m = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(out);
      if (m) resolve({ base: m[1]!, proc });
    });
    proc.on("exit", (code) => reject(new Error(`the API exited with ${code}`)));
  });
}
const running: ChildProcess[] = [];
const stopApi = (p: ChildProcess) => {
  try {
    process.kill(-p.pid!, "SIGTERM");
  } catch {
    /* gone already */
  }
};

/** One request of the check plan, exactly as the design screen showed it, with the port filled in. */
function run(c: Check): Check {
  const cmd = c.curl;
  // Security notes: step 5 calls only localhost, 127.0.0.1 or [::1].
  expect(cmd).toMatch(/ http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+\/\S*$/);
  const out = execFileSync("sh", ["-c", cmd], { encoding: "utf8" });
  const nl = out.lastIndexOf("\n");
  const body = JSON.parse(out.slice(0, nl)) as unknown;
  return { ...c, got: { status: Number(out.slice(nl + 1)), fields: Array.isArray(body) ? [] : Object.keys(body as object).sort() } };
}

let app: App | null = null;
afterEach(async () => {
  running.splice(0).forEach(stopApi);
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const shotsDir = process.env.VC_SHOTS_DIR;
const sent = async (p: Promise<ScreenOutcome>) => {
  const o = await p;
  if (o.status !== "sent") throw new Error(`screen ${o.status}`);
  return o;
};
const send = (a: App) => a.page.getByRole("button", { name: "Send to Claude" }).click();

describe.skipIf(!canRun)("end to end: /vc:api on a fixture app", () => {
  it("endpoints, designs with a mix, the agreed design, a contract agreed on the second round, the build checked on the ✓/✗ board, record", async () => {
    const cwd = repo();

    // Step 1: the OpenAPI file's paths and methods, and the callers of /orders outside the server.
    const spec = JSON.parse(readFileSync(join(cwd, "openapi.json"), "utf8")) as OpenApi;
    const ops = Object.entries(spec.paths).flatMap(([path, m]) => Object.keys(m).map((method) => `${method.toUpperCase()} ${path}`));
    expect(ops).toEqual(ENDPOINTS.map((e) => `${e.method} ${e.path}`).sort((a, b) => ops.indexOf(a) - ops.indexOf(b)));
    expect(ops).toHaveLength(3);
    expect(Object.keys(spec.paths["/orders"]!.post!.responses)).toEqual(["201", "400"]);
    const callers = execFileSync("rg", ["-l", "/orders", "--glob", "!src/**", "--glob", "!openapi.json", "--glob", "!README.md", "."], { cwd, encoding: "utf8" }).trim().split("\n");
    expect(callers).toEqual(["./client/orders-client.js"]);

    app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const f = frame(page);
    const chat: string[] = [];
    hub.attachAgent({ sessionId: null, isClosed: false, send: (t: string) => void chat.push(t), interrupt: async () => {}, close: () => {} } as never);

    // Step 2: one box per endpoint; the user says who depends on POST /orders.
    const endpoints = hub.screens.show("api-orders-endpoints.html", endpointsScreen(RESOURCE, ENDPOINTS, CHANGE));
    await expect.poll(() => f.locator(".wf-endpoint[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["n-get-orders", "n-get-orders-id", "n-post-orders"]);
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator("#n-post-orders").click({ position: { x: 4, y: 4 } });
    await f.locator(".vc-comment textarea").fill("The mobile app shows body.error as is: keep that string");
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator('textarea[name="change"]').fill(`${CHANGE} At most 50 per page.`);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "api-endpoints.png") });
    await send(app);
    const r1 = (await sent(endpoints)).result;
    expect(r1.comments).toEqual([expect.objectContaining({ selector: "#n-post-orders", note: "The mobile app shows body.error as is: keep that string" })]);
    expect(r1.fields).toMatchObject({ change: `${CHANGE} At most 50 per page.` });

    // Step 3: three designs with one part per endpoint; the user keeps A and takes B's POST /orders.
    const options = hub.screens.show("api-orders-options.html", optionsScreen(RESOURCE, LABELS, DESIGNS, DESIGN_WHY));
    await expect.poll(() => f.locator("[data-part]").evaluateAll((els) => els.map((e) => `${e.getAttribute("data-part")}@${e.id}`))).toEqual([
      "get-orders@get-orders-a",
      "post-orders@post-orders-a",
      "get-orders@get-orders-b",
      "post-orders@post-orders-b",
      "get-orders@get-orders-c",
      "post-orders@post-orders-c",
    ]);
    await f.locator('[data-choice="a"] h3').first().click();
    await f.locator("#post-orders-b").hover();
    await f.locator("#post-orders-b .vc-part-use").click();
    await f.getByRole("button", { name: "Show combined" }).click();
    await expect.poll(() => f.locator('[data-choice="a"] [data-vc-combined]').innerText()).toContain("Compatible");
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "api-options.png") });
    await send(app);
    const o2 = await sent(options);
    expect(o2.result).toMatchObject({ choices: ["a"], recommended: ["a"], mix: { "post-orders": "b" }, mixSeen: true });
    expect(readFileSync(o2.combined!, "utf8")).toContain("{error: string}");
    expect(pendingMix(readResultsLog(files.dir))).toBeNull();

    // Step 4: the agreed design with its check plan (only 127.0.0.1), a plain send; then the contract.
    const design = hub.screens.show("api-orders-design.html", designScreen(RESOURCE, AGREED, START, CHECKS));
    await expect.poll(() => f.locator(".wf-plan pre").count()).toBe(CHECKS.length);
    expect(await f.locator(".wf-plan").innerText()).toContain("writes");
    await send(app);
    expect((await sent(design)).result.choices).toEqual([]);

    // Round one: the user switches row 1 off. Round two, with the note applied: agreed.
    const round1 = submitContract(hub.screens, hub.contracts, files, { screen: "api-orders-design.html", topic: "orders-api", rows: [{ ...ROWS[0]!, content: ROWS[0]!.content.replace("1–50", "1–100") }, ...ROWS.slice(1)] });
    await expect.poll(() => f.locator(".cx-contract tbody tr").count()).toBe(3);
    expect(await f.locator(".cx-contract tbody tr").first().innerText()).toContain("/orders\tGET /orders\t200; 400 {error}");
    await f.locator('input[name="r0"]').click();
    await f.locator('input[name="r0-note"]').fill("At most 50 per page, as I wrote");
    await send(app);
    const c1 = await round1;
    expect(c1).toMatchObject({ status: "sent", contract: { state: "proposed", rows: [{ id: "get-orders", agreed: false, note: "At most 50 per page, as I wrote" }, { agreed: true }, { agreed: true }] } });
    const round2 = submitContract(hub.screens, hub.contracts, files, { screen: "api-orders-design.html", topic: "orders-api", rows: ROWS });
    await expect.poll(() => f.locator(".cx-contract tbody tr").first().innerText()).toContain("1–50");
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "api-contract.png") });
    await send(app);
    expect(await round2).toMatchObject({ status: "sent", contract: { state: "agreed" } });

    // Step 5, the build: the handler and the OpenAPI file, as the contract says (with one slip, see api-build).
    copyFileSync(BUILD, join(cwd, "src", "server.mjs"));
    const get = spec.paths["/orders"]!.get!;
    get.parameters = [{ name: "cursor" }, { name: "limit" }];
    get.responses = { "200": { description: "One page: {items: Order[], next: string | null}" }, "400": { description: "Bad limit or cursor" } };
    writeFileSync(join(cwd, "openapi.json"), `${JSON.stringify(spec, null, 2)}\n`);
    hub.contracts.markBuilt(join(cwd, "src", "server.mjs"));
    expect(hub.contracts.get("api-orders-design.html")?.state).toBe("built");
    // The Stop hook asks once for a Compare; the skill answers that the board checks this contract.
    expect(hub.contracts.stopCheck({}, true)).toMatchObject({ decision: "block", reason: expect.stringContaining("Compare") });
    expect(hub.contracts.stopCheck({}, true)).toEqual({});

    // The check board, shown before the first request and kept current while the requests run.
    let api = await startApi(cwd);
    let port = new URL(api.base).port;
    let checks = atPort(CHECKS, port);
    expect(await hub.screens.show("api-orders-check.html", checkBoard(RESOURCE, checks), undefined, { wait: false })).toEqual({ status: "shown", file: "api-orders-check.html" });
    await expect.poll(() => f.locator("#status").innerText()).toContain("0 of 6");
    for (let i = 0; i < checks.length; i++) {
      checks[i] = run(checks[i]!);
      expect(hub.screens.update("api-orders-check.html", checkBoard(RESOURCE, checks)).ok).toBe(true);
    }
    stopApi(api.proc);
    expect(checks.map((c) => c.got)).toEqual(FIRST_RUN);
    expect(checks.map(passed)).toEqual([true, false, true, true, true, true]);
    await expect.poll(() => f.locator("#status").innerText()).toContain("2 of 3 rows ✓");
    expect(await f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["c1"]);
    expect(await f.locator("#r1").innerText()).toContain("✗");
    expect(await f.locator("#r2").innerText()).toContain("✓");
    await f.locator('[data-choice="c1-fix"]').click();
    await f.locator('textarea[name="c1-note"]').fill("51 must be a 400");
    expect((await f.locator("#c1 .options").boundingBox())!.height).toBeLessThan(120);
    if (shotsDir) {
      await f.locator("#c1").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shotsDir, "api-check.png") });
    }
    await send(app);
    await expect.poll(() => chat.length).toBe(1);
    expect(chat[0]).toContain("`api-orders-check.html`, which you showed with `wait: false`");
    expect(chat[0]).toContain('"c1-fix"');
    expect(chat[0]).toContain("51 must be a 400");

    // Fix the build, never the contract, and check again on a new version of the board.
    const server = join(cwd, "src", "server.mjs");
    writeFileSync(server, readFileSync(server, "utf8").replace("const MAX_LIMIT = 100;", "const MAX_LIMIT = 50;"));
    api = await startApi(cwd);
    port = new URL(api.base).port;
    checks = atPort(CHECKS, port);
    await hub.screens.show("api-orders-check-v2.html", checkBoard(RESOURCE, checks, " (v2)"), undefined, { wait: false });
    for (let i = 0; i < checks.length; i++) checks[i] = run(checks[i]!);
    expect(hub.screens.update("api-orders-check-v2.html", checkBoard(RESOURCE, checks, " (v2)")).ok).toBe(true);
    stopApi(api.proc);
    expect(checks.every(passed)).toBe(true);
    await expect.poll(() => f.locator("#status").innerText()).toContain("all 3 rows ✓");
    expect(await f.locator(".wf-card").count()).toBe(0);
    await send(app);
    await expect.poll(() => chat.length).toBe(2);
    expect(hub.contracts.get("api-orders-design.html")).toMatchObject({ state: "built", rows: ROWS.map((r) => ({ ...r, agreed: true, note: "" })) });

    // Step 6, and a later run's step 0: the record, read back by skill and slug.
    const markdown = [
      "# API: orders",
      "",
      "## Asked",
      "",
      `- ${CHANGE} At most 50 per page. (\`api-orders-endpoints.html\`)`,
      "",
      "## Decided",
      "",
      "- Design A, with B's POST /orders (`api-orders-options.html`, shown combined)",
      "- Contract agreed on the second round (`api-orders-design.html`): get-orders, get-orders-id, post-orders",
      "- Check: all 3 rows ✓ after c1 Fix (`api-orders-check-v2.html`)",
      "",
      "## Open",
      "",
      "- `client/orders-client.js` still reads an array from GET /orders",
    ].join("\n");
    saveSkillRecord(files, { skill: "api", slug: "orders", markdown });
    expect(readSkillRecord(files, { skill: "api", slug: "orders" })).toMatchObject({ found: true, file: "api-orders.md" });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **api** `orders`: `api-orders.md`");
    // Only the build changed the project; the checks left nothing behind.
    expect(git(cwd, "status", "--porcelain").split("\n").filter(Boolean).sort()).toEqual([" M openapi.json", " M src/server.mjs"]);
    expect(existsSync(join(cwd, "node_modules"))).toBe(false);
  });
});
