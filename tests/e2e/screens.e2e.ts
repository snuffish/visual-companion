import { pathToFileURL } from "node:url";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import type { Contract } from "../../src/server/decisions/contract.js";
import { runShow } from "../../src/server/cli/show.js";
import { readResultsLog } from "../../src/server/decisions/decisions.js";
import { pendingMix } from "../../src/server/decisions/mix-gate.js";
import { cropDrawings } from "../../src/server/screens/drawings.js";
import { outcomeToolResult } from "../../src/server/screens/answer.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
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

/** The browser window inside evaluate(); this config has no DOM types. */
type Win = { getComputedStyle(el: unknown): Record<string, string> };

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

  it("Show combined swaps the part in place; Send saves the combined markup and the edit gate stays open", async () => {
    app = await openApp();
    const { hub, page, files } = app;
    const outcome = hub.screens.show("mix.html", OPTIONS());
    const f = frame(page);
    await f.locator('[data-choice="b"] h3').click();
    await f.locator("#ha").hover();
    await f.locator("#ha .vc-part-use").click();
    await f.getByRole("button", { name: "Show combined" }).click();
    // B now shows A's header in place of its own.
    await expect.poll(() => f.locator('[data-choice="b"] [data-vc-combined]').innerText()).toContain("Plain header");
    expect(await f.locator("#hb").isVisible()).toBe(false);
    await expect.poll(() => page.locator(".sfoot").first().innerText()).toContain("shown combined");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const o = await outcome;
    if (o.status !== "sent") throw new Error(o.status);
    expect(o.result).toMatchObject({ choices: ["b"], mix: { header: "a" }, mixSeen: true });
    const html = readFileSync(o.combined!, "utf8");
    expect(html).toContain("Plain header");
    expect(html).not.toContain("Split header");
    expect(o.combined).toBe(join(files.content, "mix-combined.html"));
    expect(pendingMix(readResultsLog(files.dir))).toBeNull();
  });

  it("Edit mode: typed text comes back as exact before → after, and carries to the next version", async () => {
    app = await openApp();
    const { hub, page } = app;
    const EDITABLE = (v = "") => `<h2 id="title" data-editable>Account settings${v}</h2><div class="options"><div class="option" data-choice="a"><h3>Plain</h3><button id="save" data-editable>Save</button></div></div>`;
    const v1 = hub.screens.show("copy.html", EDITABLE());
    const f = frame(page);
    await page.getByRole("button", { name: "✏ Edit", exact: true }).click();
    await f.locator("#save").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" changes");
    await page.keyboard.press("Enter");
    await expect.poll(() => page.locator(".sfoot").first().innerText()).toContain("1 edit");
    // Leaving Edit mode with Esc from the frame updates the pane's button.
    await f.locator("body").press("Escape");
    await expect.poll(() => page.getByRole("button", { name: "✏ Edit", exact: true }).isVisible()).toBe(true);
    await page.getByRole("button", { name: "Send to Claude" }).click();
    expect(await sent(v1)).toMatchObject({ edits: [{ selector: "#save", choice: "a", before: "Save", after: "Save changes" }], labels: { a: "Plain" } });

    const v2 = hub.screens.show("copy-v2.html", EDITABLE(" v2"));
    await expect.poll(() => frame(page).locator("#save").innerText()).toBe("Save changes");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    expect(await sent(v2)).toMatchObject({ edits: [{ selector: "#save", before: "Save", after: "Save changes" }] });
  });

  it("no Edit button on a screen without editable text", async () => {
    app = await openApp();
    const { hub, page } = app;
    void hub.screens.show("plain.html", OPTIONS());
    await expect.poll(() => frame(page).locator('[data-choice="a"]').count()).toBe(1);
    await page.waitForTimeout(300);
    expect(await page.getByRole("button", { name: "✏ Edit", exact: true }).count()).toBe(0);
  });

  it("Tokens, viewport and Dark: the frame restyles live and the result says what the user looked at", async () => {
    app = await openApp();
    const { hub, page } = app;
    const TOKENS = (v = "") => `<style data-tokens>:root{ --accent: #2b6cb0; /* color */ --radius: 6px; /* length */ }</style>
<style>.vc-theme-dark body{ background:#111 } .wf-b{ background:var(--accent); border-radius:var(--radius); color:#fff; padding:8px } @media (max-width: 400px) { .wf-b { display:block } }</style>
<div class="options"><div class="option" data-choice="a"><h3>A${v}</h3><span class="wf-b" id="btn">Save</span></div></div>`;
    const v1 = hub.screens.show("look.html", TOKENS());
    const f = frame(page);
    await f.locator("#btn").waitFor();
    await page.getByRole("button", { name: /Tokens/ }).click();
    await page.getByLabel("--radius value").fill("12");
    await expect.poll(() => f.locator("#btn").evaluate((el) => (globalThis as unknown as Win).getComputedStyle(el).borderTopLeftRadius)).toBe("12px");
    await page.getByRole("radio", { name: "360" }).click();
    await expect.poll(() => page.locator("iframe.screen-frame").evaluate((el) => (el as unknown as { getBoundingClientRect(): { width: number } }).getBoundingClientRect().width)).toBe(360);
    await expect.poll(() => f.locator("#btn").evaluate((el) => (globalThis as unknown as Win).getComputedStyle(el).display)).toBe("block");
    await page.getByRole("button", { name: "☾ Dark" }).click();
    await expect.poll(() => f.locator("html").getAttribute("class")).toContain("vc-theme-dark");
    await expect.poll(() => page.locator(".sfoot").first().innerText()).toMatch(/1 token\n360 px\ndark/);
    await page.getByRole("button", { name: "Send to Claude" }).click();
    expect(await sent(v1)).toMatchObject({ tokens: { "--radius": "12px" }, viewport: 360, theme: "dark" });

    // The next version keeps the tokens (carried) and the pane's view.
    const v2 = hub.screens.show("look-v2.html", TOKENS(" v2"));
    await expect.poll(() => frame(page).locator("#btn").evaluate((el) => (globalThis as unknown as Win).getComputedStyle(el).borderTopLeftRadius)).toBe("12px");
    await expect.poll(() => frame(page).locator("html").getAttribute("class")).toContain("vc-theme-dark");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    expect(await sent(v2)).toMatchObject({ tokens: { "--radius": "12px" }, viewport: 360, theme: "dark" });
  });

  it("wait: false and update_screen: the board updates in place with picks kept, and Send becomes a chat message", async () => {
    app = await openApp();
    const { hub, page } = app;
    const sentText: string[] = [];
    hub.attachAgent({ sessionId: null, isClosed: false, send: (t: string) => void sentText.push(t), interrupt: async () => {}, close: () => {} } as never);
    const BOARD = (done: number) => `<h2>Build progress</h2><ol id="steps">${["Schema", "API", "UI"].map((s, i) => `<li id="s${i}">${i < done ? "✓" : "…"} ${s}</li>`).join("")}</ol>
<div class="options"><div class="option" data-choice="go"><h3>Looks right</h3></div><div class="option" data-choice="stop"><h3>Stop and ask me</h3></div></div>`;
    expect(await hub.screens.show("board.html", BOARD(1), undefined, { wait: false })).toEqual({ status: "shown", file: "board.html" });
    const f = frame(page);
    await f.locator('[data-choice="go"] h3').click();
    await page.waitForTimeout(300);
    expect(hub.screens.update("board.html", BOARD(2)).ok).toBe(true);
    await expect.poll(() => frame(page).locator("#s1").innerText()).toContain("✓");
    // The pick made before the update is still there.
    await expect.poll(() => frame(page).locator(".selected[data-choice]").getAttribute("data-choice")).toBe("go");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    await expect.poll(() => sentText.length).toBe(1);
    expect(sentText[0]).toContain("The user answered screen `board.html`, which you showed with `wait: false`");
    expect(sentText[0]).toContain('"go"');
    await expect.poll(() => page.locator(".rail").innerText()).toContain("The user answered screen");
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
    for (const mode of ["Onion skin", "Swipe", "Side by side"]) await page.getByRole("radio", { name: mode }).click();
    await expect.poll(() => page.locator("iframe.compare-before, iframe.compare-after").count()).toBe(2);
    await page.getByRole("radio", { name: "Diff" }).click();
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
    await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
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
    const content = await outcomeToolResult(o, crop);
    const body = JSON.parse((content[0] as { text: string }).text);
    expect(body.result.drawings).toEqual([expect.objectContaining({ note: "make this calmer", elements: ["#target"], w: 220, h: 140, image: expect.stringMatching(/drawings\/draw-1\.png$/) })]);
    expect(content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
    // The crop shows the red block the box was drawn around.
    const png = PNG.sync.read(readFileSync(body.result.drawings[0].image));
    const mid = ((png.height >> 1) * png.width + (png.width >> 1)) * 4;
    expect(Array.from(png.data.subarray(mid, mid + 3))).toEqual([255, 0, 0]);
  });

  it("a box drawn on a wait: false screen reaches Claude's chat message with its cropped image, strokes out", async () => {
    app = await openApp();
    const { hub, page } = app;
    const sends: { text: string; images: { mimeType: string; data: string }[] }[] = [];
    hub.attachAgent({ sessionId: null, isClosed: false, send: (text: string, _r?: string, images: { mimeType: string; data: string }[] = []) => void sends.push({ text, images }), interrupt: async () => {}, close: () => {} } as never);
    const html = `<div style="padding:40px"><div id="target" style="width:200px;height:120px;background:rgb(255,0,0)"></div></div>`;
    expect(await hub.screens.show("board-draw.html", html, undefined, { wait: false })).toEqual({ status: "shown", file: "board-draw.html" });
    await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
    const box = (await frame(page).locator("#target").boundingBox())!;
    await page.mouse.move(box.x - 10, box.y - 10);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 10, box.y + box.height + 10, { steps: 5 });
    await page.mouse.up();
    await frame(page).locator(".vc-box-note textarea").fill("calmer here");
    await expect.poll(() => page.locator(".sfoot").first().innerText()).toContain("1 drawing");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1);
    const [m] = sends;
    expect(m!.text).toContain("The user answered screen `board-draw.html`, which you showed with `wait: false`");
    expect(m!.text).toContain('"calmer here"');
    expect(m!.text).toMatch(/"image": ".*drawings\/board-draw-1\.png"/);
    expect(m!.text).not.toContain('"strokes"');
    expect(m!.images).toHaveLength(1);
    // The image is the crop: red at its centre, where the box was drawn around the block.
    const png = PNG.sync.read(Buffer.from(m!.images[0]!.data, "base64"));
    const mid = ((png.height >> 1) * png.width + (png.width >> 1)) * 4;
    expect(Array.from(png.data.subarray(mid, mid + 3))).toEqual([255, 0, 0]);
  });

  it("a pen circle and an arrow from one block to another reach Claude as one mark with from → to and a painted crop", async () => {
    app = await openApp();
    const { hub, page, files, server } = app;
    const html = `<div style="padding:60px;display:flex;gap:160px"><div id="a" style="width:120px;height:80px;background:rgb(0,128,255)"></div><div id="b" style="width:120px;height:80px;background:rgb(0,200,0)"></div></div>`;
    const outcome = hub.screens.show("mark.html", html);
    await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
    await page.getByRole("radio", { name: "〰 Pen", exact: true }).click();
    const a = (await frame(page).locator("#a").boundingBox())!;
    const b = (await frame(page).locator("#b").boundingBox())!;
    const [cx, cy] = [a.x + a.width / 2, a.y + a.height / 2];
    // A circle around #a, with the real mouse.
    await page.mouse.move(cx + 90, cy);
    await page.mouse.down();
    for (let i = 1; i <= 36; i++) await page.mouse.move(cx + 90 * Math.cos((i * Math.PI) / 18), cy + 60 * Math.sin((i * Math.PI) / 18));
    await page.mouse.up();
    await page.getByRole("radio", { name: "↗ Arrow", exact: true }).click();
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => page.locator(".sfoot").first().innerText()).toContain("1 drawing");
    await frame(page).locator(".vc-box-note textarea").fill("move this over there");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const o = await outcome;
    if (o.status !== "sent") throw new Error(o.status);
    const [mark] = o.result.drawings!;
    expect(mark).toMatchObject({ kind: "mark", note: "move this over there", arrows: [{ fromElement: "#a", toElement: "#b" }] });
    expect(mark!.strokes).toHaveLength(1);
    const crop = (file: string, shapes: Parameters<typeof cropDrawings>[2]) =>
      cropDrawings({ shoot: app!.shoot, screenUrl: (f) => (hub.screens.idOf(f) ? server.screenUrl(hub.screens.idOf(f)!) : null), dir: files.dir }, file, shapes);
    const content = await outcomeToolResult(o, crop);
    const body = JSON.parse((content[0] as { text: string }).text);
    expect(body.result.drawings[0].strokes).toBeUndefined();
    expect(body.result.drawings[0].arrows).toEqual([expect.objectContaining({ fromElement: "#a", toElement: "#b" })]);
    expect(content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
    // The crop is purple along the stroke.
    const png = PNG.sync.read(readFileSync(body.result.drawings[0].image));
    const [ox, oy] = [Math.max(0, Math.floor(mark!.x - 16)), Math.max(0, Math.floor(mark!.y - 16))];
    for (const [x, y] of mark!.strokes![0]!.slice(0, 5)) {
      const i = ((y - oy) * png.width + (x - ox)) * 4;
      expect(Array.from(png.data.subarray(i, i + 3))).toEqual([0xbf, 0x5a, 0xf2]);
    }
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
    // Export lives in the rail strip's ⋯ menu.
    await page.getByRole("button", { name: "More" }).first().click();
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
    await page.getByRole("button", { name: "More" }).first().click();
    await expect.poll(() => page.getByRole("button", { name: "⇩ Export" }).getAttribute("title")).toContain("export.html");
    await view.close();
  });

  it("vc show: a terminal's screen, with its image, is answered in the page and printed as JSON", async () => {
    app = await openApp({}, { cliToken: "e2e-token" });
    const { hub, page, server } = app;
    const dir = tempDir("vc-e2e-show-");
    const png = new PNG({ width: 4, height: 3 });
    png.data.fill(200);
    writeFileSync(join(dir, "logo.png"), PNG.sync.write(png));
    writeFileSync(join(dir, "pick.html"), `<img id="logo" src="logo.png"><div class="options"><div class="option" data-choice="a"><h3>Plain</h3></div><div class="option" data-choice="b"><h3>Split</h3></div></div>`);
    const port = server.ports[0]!;
    const run = runShow(
      { file: join(dir, "pick.html"), port: null, timeoutSec: null },
      { root: dir, repo: null, list: () => [{ pid: process.pid, port, token: "e2e-token", cwd: dir, repo: null, at: 1 }], log: () => {} },
    );
    const f = frame(page);
    await expect.poll(() => f.locator("#logo").evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth)).toBe(4);
    await expect.poll(() => page.getByText(/A terminal session sent pick\.html with vc show/).count()).toBe(1);
    await f.getByText("Split").click();
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r = await run;
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ status: "sent", file: "pick.html", result: { choices: ["b"] } });
    expect(hub.screens.current()).toBeNull();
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
    await expect.poll(() => (existsSync(join(repo, "docs", "decisions")) ? readdirSync(join(repo, "docs", "decisions")).sort() : [])).toEqual(["0001-headers.json", "0001-headers.md"]);
    expect(readFileSync(join(repo, "docs", "decisions", "0001-headers.md"), "utf8")).toContain("# 0001. headers");
    // The mockup was never shown in this run, so the record says it was not copied.
    expect(JSON.parse(readFileSync(join(repo, "docs", "decisions", "0001-headers.json"), "utf8"))).toMatchObject({ id: "0001", topic: "headers", status: "active", mockup: { path: null } });
    await expect.poll(() => page.locator(".contract-chip").innerText()).toContain("Saved");
    await expect(page.getByRole("button", { name: "Save to repo" }).count()).resolves.toBe(0);
    // A new version of the same topic: one card asks before 0001 is marked superseded.
    hub.contracts.save({ ...contract, screen: "headers-v2.html", file: "contract-headers-v2-1.html", updatedAt: Date.now() });
    await page.getByRole("button", { name: "Save to repo" }).click();
    await expect.poll(() => page.getByText(/0001 \(headers, headers\.html\) becomes superseded/).count()).toBe(1);
    await page.getByRole("button", { name: "Allow", exact: true }).click();
    await expect.poll(() => existsSync(join(repo, "docs", "decisions", "0002-headers-v2.json"))).toBe(true);
    expect(JSON.parse(readFileSync(join(repo, "docs", "decisions", "0001-headers.json"), "utf8"))).toMatchObject({ status: "superseded", supersededBy: "0002" });
    expect(readFileSync(join(repo, "docs", "decisions", "0001-headers.md"), "utf8")).toContain("- **Status:** Superseded by 0002");
  });
});
