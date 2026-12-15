import { describe, expect, it } from "vitest";
import { appPerTest, canRun, frame, type App } from "./harness.js";

const open = appPerTest();

/** A screen wider and taller than the pane, so there is somewhere to pan to. */
const WIDE = `<h2>Wide</h2><div id="wide" style="width:2400px;height:1600px;background:#eef3ff">far</div>`;

/** The frame page's scroll offset. */
const scrolled = (a: App) => frame(a.page).locator("body").evaluate((b) => ({ x: b.ownerDocument.defaultView!.scrollX, y: b.ownerDocument.defaultView!.scrollY }));

/** Space held, a drag of 200 px left and 100 px up from the middle of the frame. */
async function spaceDrag(a: App) {
  const box = (await a.page.locator("iframe.screen-frame").first().boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.page.mouse.click(x, y);
  await a.page.keyboard.down("Space");
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  await a.page.mouse.move(x - 100, y - 50, { steps: 4 });
  await a.page.mouse.move(x - 200, y - 100, { steps: 4 });
  await a.page.mouse.up();
  await a.page.keyboard.up("Space");
}

describe.skipIf(!canRun)("end to end: Space+drag pans the screen", () => {
  it("at 100% in the fit width, the drag scrolls the frame's own page", async () => {
    const a = await open();
    void a.hub.screens.show("wide.html", WIDE);
    await frame(a.page).locator("#wide").waitFor();
    await spaceDrag(a);
    await expect.poll(() => scrolled(a)).toEqual({ x: 200, y: 100 });
  });

  it("zoomed in, the drag still scrolls the frame's page, by the drag in its own pixels", async () => {
    const a = await open();
    void a.hub.screens.show("wide.html", WIDE);
    await frame(a.page).locator("#wide").waitFor();
    const bar = a.page.getByRole("toolbar", { name: "View" });
    await bar.getByRole("button", { name: "Zoom in" }).click();
    await bar.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(() => bar.getByRole("button", { name: /Reset zoom \(now 1[2-9]\d%\)/ }).count()).toBe(1);
    await spaceDrag(a);
    const s = await scrolled(a);
    // Zoomed, 200 screen pixels are fewer frame pixels: the page moves with the pointer, not faster.
    expect(s.x).toBeGreaterThan(100);
    expect(s.x).toBeLessThan(200);
    expect(s.y).toBeGreaterThan(50);
    expect(s.y).toBeLessThan(100);
  });
});
