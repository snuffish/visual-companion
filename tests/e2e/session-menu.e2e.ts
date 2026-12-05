import { afterAll, afterEach, describe, expect, it } from "vitest";
import { canRun, closeBrowser, openApp, type App } from "./harness.js";

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

/** The focused field's label text, or the focused element's aria-label. */
const focusedLabel = (a: App) =>
  a.page.evaluate<string | null>(`(() => {
    const el = document.activeElement;
    return el?.closest("label")?.firstElementChild?.textContent ?? el?.getAttribute("aria-label") ?? null;
  })()`);

// ui-sdk's Popover moves focus, which jsdom doesn't do.
describe.skipIf(!canRun)("end to end: the session menu's focus", () => {
  it("opening focuses the first field; Escape closes it back onto the button", async () => {
    app = await openApp();
    const { page } = app;
    const trigger = page.getByRole("button", { name: "Model, effort and mode" });
    await trigger.click();
    await expect.poll(() => focusedLabel(app!)).toBe("Model");
    await page.keyboard.press("Escape");
    await expect.poll(() => page.getByRole("dialog", { name: "Session settings" }).count()).toBe(0);
    expect(await focusedLabel(app)).toBe("Model, effort and mode");
  });

  it("closes when focus leaves it or on a click outside", async () => {
    app = await openApp();
    const { page } = app;
    const trigger = page.getByRole("button", { name: "Model, effort and mode" });
    const dialog = page.getByRole("dialog", { name: "Session settings" });
    await trigger.click();
    await expect.poll(() => dialog.count()).toBe(1);
    await page.getByLabel("Message Claude").focus();
    await expect.poll(() => dialog.count()).toBe(0);
    await trigger.click();
    await expect.poll(() => dialog.count()).toBe(1);
    await page.mouse.click(300, 500);
    await expect.poll(() => dialog.count()).toBe(0);
  });
});
