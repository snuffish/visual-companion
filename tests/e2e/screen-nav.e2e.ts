import { afterAll, afterEach, describe, expect, it } from "vitest";
import { canRun, closeBrowser, frame, openApp, type App } from "./harness.js";

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const PICK = `<h2>Header</h2><div class="options">
  <div class="option" data-choice="A"><h3>Plain</h3></div>
  <div class="option" data-choice="B"><h3>Split</h3></div>
</div><p class="note-target">Something to comment on</p>`;

describe.skipIf(!canRun)("end to end: screen navigation (strip, fan, topic steps)", () => {
  it("a sent screen shows ✓ and its letter in the strip; the fan opens its versions; steps move by topic", async () => {
    app = await openApp();
    const { hub, page } = app;
    const v1 = hub.screens.show("header.html", PICK);
    await frame(page).getByText("Split").click();
    await page.getByRole("button", { name: /^Send to Claude/ }).click();
    expect(await v1).toMatchObject({ status: "sent", result: { choices: ["B"] } });
    void hub.screens.show("nav.html", PICK);
    void hub.screens.show("header-v2.html", PICK);
    await expect.poll(() => page.locator(".pane-file").first().textContent()).toBe("header-v2.html");
    expect(await page.locator(".pane:not([hidden]) .steps-count").textContent()).toBe("01 / 02");

    await page.getByRole("button", { name: /show the strip/ }).click();
    const strip = page.getByRole("toolbar", { name: "Screens by topic" });
    await expect.poll(() => strip.locator(".strip-frame").count()).toBe(2);
    await page.getByRole("button", { name: /^01 header, 2 versions/ }).click();
    const fan = page.getByRole("toolbar", { name: "Versions of header" });
    await expect.poll(() => fan.locator(".strip-frame").allTextContents()).toEqual(["v1✓ B", "v2"]);
    await page.keyboard.press("Escape");
    await expect.poll(() => fan.count()).toBe(0);

    await page.getByRole("button", { name: "Next topic" }).click();
    await expect.poll(() => page.locator(".pane:not([hidden]) .steps-count").textContent()).toBe("02 / 02");
  });

  it("S works with the screen frame focused: the sheet opens and the frame stays loaded", async () => {
    app = await openApp();
    const { hub, page } = app;
    void hub.screens.show("one.html", PICK);
    await frame(page).getByText("Split").click();
    await page.keyboard.press("s");
    await expect.poll(() => page.locator(".pane.sheet-open").count()).toBe(1);
    await page.keyboard.press("s");
    await expect.poll(() => page.locator(".pane.sheet-open").count()).toBe(0);
    // The pick made before the sheet opened is still on the screen.
    await expect.poll(() => frame(page).locator('[data-choice="B"].selected').count()).toBe(1);
  });

  it("the pane never scrolls sideways with the strip open, at rails 380, 660 and 900", async () => {
    app = await openApp();
    const { hub, page } = app;
    for (const f of ["header.html", "nav-layout.html", "empty-state.html", "settings-form.html", "color-tokens.html", "header-v2.html"]) void hub.screens.show(f, PICK, undefined, { asker: { kind: "subagent", id: f, label: f } });
    await expect.poll(() => page.locator(".pane-file").first().textContent()).not.toBe("");
    for (const rail of [380, 660, 900]) {
      await page.evaluate((px) => localStorage.setItem("vc.railWidth", String(px)), rail);
      await page.reload();
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: /show the strip/ }).click();
      await expect.poll(() => page.locator(".strip .strip-frame").count()).toBe(5);
      const over = await page.locator(".pane:not([hidden])").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(over, `rail ${rail}`).toBeLessThanOrEqual(0);
    }
  });
});
