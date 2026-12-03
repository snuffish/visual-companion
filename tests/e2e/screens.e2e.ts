import { pathToFileURL } from "node:url";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import type { Contract } from "../../server/contract.js";
import { cropDrawings } from "../../server/drawings.js";
import { screenToolContent } from "../../server/show-screen.js";
import type { ScreenOutcome } from "../../server/show-screen.js";
import { tempDir } from "../server/helpers.js";
import { canRun, closeBrowser, frame, openApp, type App } from "./harness.js";

const OPTIONS = (v = "") => `
<div class="options">
  <div class="option" data-choice="a"><div class="letter">A</div><div class="content"><h3>Plain${v}</h3>
    <div data-part="header" id="ha" style="background:#555;color:#fff;padding:10px">Plain header</div></div></div>
  <div class="option" data-choice="b"><div class="letter">B</div><div class="content"><h3>Split${v} <span class="recommended">Recommended</span></h3>
    <div data-part="header" id="hb" style="background:#2b6cb0;color:#fff;padding:10px">Split header</div></div></div>
</div>
<div class="section"><input type="range" name="height" min="40" max="100" value="60" data-unit="px"></div>
<div class="section"><textarea name="notes"></textarea></div>`;

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const sent = async (p: Promise<ScreenOutcome>) => {
  const o = await p;
  if (o.status !== "sent") throw new Error(`screen ${o.status}`);
  return o.result;
};

describe.skipIf(!canRun)("end to end: the screen loop in a real browser", () => {
  it("pick, slider, field and comment survive a reload, then Send returns them", async () => {
    app = await openApp();
    const { hub, page } = app;
    const outcome = hub.screens.show("headers.html", OPTIONS());
    const f = frame(page);
    await f.locator('[data-choice="b"] h3').click();
    await f.locator('input[name="height"]').fill("80");
    await f.locator('textarea[name="notes"]').fill("keep it calm");
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator("#ha").click();
    await f.locator(".vc-comment textarea").fill("too dark");
    await page.waitForTimeout(300);

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect.poll(() => frame(page).locator(".selected[data-choice]").getAttribute("data-choice")).toBe("b");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r = await sent(outcome);
    expect(r).toMatchObject({
      choices: ["b"],
      sliders: { height: 80 },
      fields: { notes: "keep it calm" },
      comments: [{ selector: "#ha", note: "too dark", choice: "a", part: "header" }],
      recommended: ["b"],
    });
  });

  it("mix and match: keep B, take A's header", async () => {
    app = await openApp();
    const { hub, page } = app;
    const outcome = hub.screens.show("mix.html", OPTIONS());
    const f = frame(page);
    await f.locator('[data-choice="b"] h3').click();
    await f.locator("#ha").hover();
    await f.locator("#ha .vc-part-use").click();
    await expect.poll(() => page.locator(".sfoot").first().innerText()).toContain("header from Plain");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    expect(await sent(outcome)).toMatchObject({ choices: ["b"], mix: { header: "a" }, labels: { a: "Plain", b: "Split" } });
  });

  it("a new version starts from the earlier answer; compare and pixel diff work", async () => {
    app = await openApp();
    const { hub, page } = app;
    const v1 = hub.screens.show("headers.html", OPTIONS());
    await frame(page).locator('[data-choice="a"] h3').click();
    await page.getByRole("button", { name: "Send to Claude" }).click();
    await sent(v1);

    const v2 = hub.screens.show("headers-v2.html", OPTIONS(" v2"));
    await expect.poll(() => frame(page).locator(".selected[data-choice]").getAttribute("data-choice")).toBe("a");
    await expect(page.getByText("↳ from headers.html").isVisible()).resolves.toBe(true);

    await page.getByRole("button", { name: "⇆ Compare" }).click();
    for (const mode of ["Onion skin", "Swipe", "Side by side"]) await page.getByRole("button", { name: mode }).click();
    await expect.poll(() => page.locator("iframe.compare-before, iframe.compare-after").count()).toBe(2);
    await page.getByRole("button", { name: "Diff" }).click();
    await expect.poll(() => page.locator(".diff-summary").innerText(), { timeout: 30_000 }).toMatch(/% match\s+at \d+px/);
    await expect(page.locator("img.diff-image").getAttribute("src")).resolves.toMatch(/^data:image\/png;base64,/);
    await page.getByRole("button", { name: "Back to the current screen" }).click();
    await page.getByRole("button", { name: "Send to Claude" }).click();
    expect(await sent(v2)).toMatchObject({ choices: ["a"] });
  });

  it("a box drawn over an area reaches Claude with its note, the elements and a cropped image", async () => {
    app = await openApp();
    const { hub, page, files, server } = app;
    const html = `<div style="padding:40px"><div id="target" style="width:200px;height:120px;background:rgb(255,0,0)"></div><p id="other" style="margin-top:300px">far below</p></div>`;
    const outcome = hub.screens.show("draw.html", html);
    await page.getByRole("button", { name: "▭ Draw (D)" }).click();
    const box = (await frame(page).locator("#target").boundingBox())!;
    await page.mouse.move(box.x - 10, box.y - 10);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 10, box.y + box.height + 10, { steps: 5 });
    await page.mouse.up();
    await frame(page).locator(".vc-box-note textarea").fill("make this calmer");
    await expect.poll(() => page.locator(".sfoot").first().innerText()).toContain("1 drawing");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const o = await outcome;
    const crop = (file: string, shapes: Parameters<typeof cropDrawings>[2]) =>
      cropDrawings({ shoot: app!.shoot, screenUrl: (f) => (hub.screens.idOf(f) ? server.screenUrl(hub.screens.idOf(f)!) : null), dir: files.dir }, file, shapes);
    const content = await screenToolContent(o, crop);
    const body = JSON.parse((content[0] as { text: string }).text);
    expect(body.result.drawings).toEqual([expect.objectContaining({ note: "make this calmer", elements: ["#target"], w: 220, h: 140, image: expect.stringMatching(/drawings\/draw-1\.png$/) })]);
    expect(content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
    // The crop shows the red block the box was drawn around.
    const png = PNG.sync.read(readFileSync(body.result.drawings[0].image));
    const mid = ((png.height >> 1) * png.width + (png.width >> 1)) * 4;
    expect(Array.from(png.data.subarray(mid, mid + 3))).toEqual([255, 0, 0]);
  });

  it("scoring options and deferring the decision reach Claude", async () => {
    app = await openApp();
    const { hub, page } = app;
    const html = `<div class="options" data-criteria="Effort, Fit"><div class="option" data-choice="a"><h3>Plain</h3></div><div class="option" data-choice="b"><h3>Split</h3></div></div>`;
    const outcome = hub.screens.show("score.html", html);
    const f = frame(page);
    await f.getByRole("radiogroup", { name: "Effort for a" }).getByRole("radio", { name: "4" }).click();
    await f.getByRole("radiogroup", { name: "Fit for b" }).getByRole("radio", { name: "5" }).click();
    await expect.poll(() => page.locator(".sfoot").first().innerText()).toContain("2 options scored");
    await page.getByLabel("Your answer").selectOption("defer");
    await page.getByLabel("Message for the whole screen").fill("after the user study");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    expect(await sent(outcome)).toMatchObject({ choices: [], scores: { a: { Effort: 4 }, b: { Fit: 5 } }, verdict: "defer", message: "after the user study" });
  });

  it("Export downloads the session as one HTML file that opens offline with the picks marked", async () => {
    app = await openApp();
    const { hub, page } = app;
    const outcome = hub.screens.show("export.html", `<div class="options"><div class="option" data-choice="a"><h3>Plain</h3></div><div class="option" data-choice="b"><h3>Split</h3></div></div>`);
    await frame(page).getByText("Split").click();
    await page.getByLabel("Message for the whole screen").fill("split reads better");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    await sent(outcome);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "⇩ Export" }).click();
    const got = await download;
    expect(got.suggestedFilename()).toMatch(/-vc-\d{4}-\d{2}-\d{2}\.html$/);
    const file = join(tempDir("vc-e2e-export-"), got.suggestedFilename());
    await got.saveAs(file);
    const html = readFileSync(file, "utf8");
    expect(html).toContain("split reads better");
    expect(html).not.toMatch(/<script/i);
    // Opened on its own, the static copy shows B picked and nothing runs or loads.
    const view = await page.context().browser()!.newPage();
    await view.goto(pathToFileURL(file).href);
    const shot = view.frameLocator("iframe").first();
    await expect.poll(() => shot.locator('[data-choice="b"]').getAttribute("class")).toContain("selected");
    expect(await shot.locator('[data-choice="a"]').getAttribute("class")).not.toContain("selected");
    await expect.poll(() => page.getByRole("button", { name: "⇩ Export" }).getAttribute("title")).toContain("export.html");
    await view.close();
  });

  it("an approval card answered in the page reaches the tool call", async () => {
    app = await openApp();
    const decision = app.hub.cards.canUseTool("Bash", { command: "npm test" }, { signal: new AbortController().signal, toolUseID: "t1" } as never);
    await app.page.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(decision).resolves.toMatchObject({ behavior: "allow" });
  });

  it("Save to repo asks for the folder once, writes the record and marks the chip", async () => {
    const repo = tempDir("vc-e2e-repo-");
    app = await openApp({ repoRoot: async () => repo });
    const { hub, page } = app;
    const contract: Contract = {
      screen: "headers.html",
      version: 1,
      state: "approved",
      reminded: false,
      file: "contract-headers-1.html",
      rows: [{ id: "r0", region: "Header", label: "Save", look: "dark, filled", content: "Save", lines: 1, replaces: "", agreed: true, note: "" }],
      updatedAt: Date.now(),
    };
    hub.contracts.save(contract);
    await page.getByRole("button", { name: "Save to repo" }).click();
    await page.getByRole("button", { name: "Allow", exact: true }).click();
    await expect.poll(() => (existsSync(join(repo, "docs", "decisions")) ? readdirSync(join(repo, "docs", "decisions")) : [])).toEqual(["0001-headers.md"]);
    expect(readFileSync(join(repo, "docs", "decisions", "0001-headers.md"), "utf8")).toContain("# 0001. headers");
    await expect.poll(() => page.locator(".contract-chip").innerText()).toContain("Saved");
    await expect(page.getByRole("button", { name: "Save to repo" }).count()).resolves.toBe(0);
  });
});
