import { afterAll, afterEach, describe, expect, it } from "vitest";
import { canRun, closeBrowser, openApp, type App } from "./harness.js";

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const SCREEN = (title: string, pad: number) => `<h2 id="title">${title}</h2><div class="card" id="box" style="padding:${pad}px;border:1px solid #ccc">Body copy</div>`;

describe.skipIf(!canRun)("end to end: notes in the compare view", () => {
  it("comment and draw on the newer screen, then Send reaches Claude naming both screens, with the crop", async () => {
    app = await openApp();
    const { hub, page } = app;
    const sends: { text: string; images: { mimeType: string; data: string }[] }[] = [];
    hub.attachAgent({ sessionId: null, isClosed: false, send: (text: string, _r?: string, images: { mimeType: string; data: string }[] = []) => sends.push({ text, images }), interrupt: async () => {}, close: () => {} } as never);
    void hub.screens.show("layout.html", SCREEN("Settings", 8), undefined, { wait: false });
    void hub.screens.show("layout-v2.html", SCREEN("Your settings", 32), undefined, { wait: false });
    await page.getByRole("button", { name: /Compare/ }).click();
    const pane = page.locator(".pane.compare");
    const after = page.frameLocator(".compare-after");
    await after.locator("#title").waitFor();
    await pane.getByRole("button", { name: /Comment/ }).click();
    await after.locator("#title").click();
    await after.locator(".vc-comment textarea").fill("Keep the old title");
    await pane.getByRole("button", { name: /Draw/ }).click();
    const box = (await page.locator(".compare-after").boundingBox())!;
    const card = (await after.locator("#box").boundingBox())!;
    await page.mouse.move(card.x + 2, card.y + 2);
    await page.mouse.down();
    await page.mouse.move(card.x + card.width - 2, card.y + card.height - 2, { steps: 4 });
    await page.mouse.up();
    expect(card.x).toBeGreaterThanOrEqual(box.x);
    await after.locator(".vc-box-note textarea").fill("Too much padding");
    await expect.poll(() => pane.locator(".compare-sum").textContent()).toBe("1 comment · 1 drawing on layout-v2.html");
    await pane.getByLabel("Message about layout-v2.html").fill("Closer to the first one");
    await pane.getByRole("button", { name: "Send to Claude" }).click();
    // Send waits for the drawn box's crop, a headless Chrome shot (about 0.8 s here): more than
    // expect.poll's 1 s default allows on a slower runner.
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1);
    const { text, images } = sends[0]!;
    expect(text).toContain("The user compared screen `layout-v2.html` (newer) with `layout.html`");
    expect(text).toContain("Closer to the first one");
    expect(text).toContain('Comment on `#title`: "Keep the old title"');
    expect(text).toMatch(/2\. Boxed an area \d+×\d+ px .*"Too much padding"; covers `#box`; image 1 below/);
    expect(images).toHaveLength(1);
    await expect.poll(() => pane.locator(".compare-sum").textContent()).toBe("Comment or draw on layout-v2.html to send Claude notes");
    expect(await page.locator(".rail .chat").textContent()).toContain("Closer to the first one");
  });
});
