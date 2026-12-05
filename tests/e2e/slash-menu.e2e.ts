import { afterAll, afterEach, describe, expect, it } from "vitest";
import { canRun, closeBrowser, openApp, type App } from "./harness.js";

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const COMMANDS = [
  { name: "compact", description: "Free up context", argumentHint: "[focus]" },
  { name: "commit", description: "Commit the change", argumentHint: "" },
  { name: "review", description: "Review code", argumentHint: "" },
  { name: "init", description: "Set up CLAUDE.md", argumentHint: "" },
  { name: "recompile", description: "Build again", argumentHint: "" },
];

async function open(): Promise<App> {
  app = await openApp();
  app.hub.setCommands(COMMANDS);
  return app;
}

const names = (a: App) => a.page.getByRole("listbox", { name: "Slash commands" }).getByRole("option").allTextContents();

// ui-sdk's Trigger Menu reads real key and selection events, which jsdom doesn't give it.
describe.skipIf(!canRun)("end to end: the composer's / menu", () => {
  it("lists prefix matches before substring ones, and Tab completes the highlighted one", async () => {
    const a = await open();
    const box = a.page.getByLabel("Message Claude");
    await box.pressSequentially("/co");
    await expect.poll(() => names(a)).toEqual([
      expect.stringMatching(/^\/compact\[focus\]/),
      expect.stringMatching(/^\/commit/),
      expect.stringMatching(/^\/recompile/),
    ]);
    await a.page.keyboard.press("ArrowDown");
    await a.page.keyboard.press("Tab");
    expect(await box.inputValue()).toBe("/commit ");
    await expect.poll(() => a.page.getByRole("listbox").count()).toBe(0);
  });

  it("opens only at the start of the box", async () => {
    const a = await open();
    const box = a.page.getByLabel("Message Claude");
    await box.pressSequentially("hi /co");
    await a.page.waitForTimeout(200);
    expect(await a.page.getByRole("listbox").count()).toBe(0);
  });

  it("Enter completes a partial name, and sends a fully typed one", async () => {
    const a = await open();
    const box = a.page.getByLabel("Message Claude");
    await box.pressSequentially("/rev");
    await expect.poll(() => names(a)).toHaveLength(1);
    await a.page.keyboard.press("Enter");
    expect(await box.inputValue()).toBe("/review ");
    await box.fill("");
    await box.pressSequentially("/init");
    await expect.poll(() => names(a)).toHaveLength(1);
    await a.page.keyboard.press("Enter");
    await expect.poll(() => box.inputValue()).toBe("");
  });

  it("Escape closes the menu and keeps the text and the focus", async () => {
    const a = await open();
    const box = a.page.getByLabel("Message Claude");
    await box.pressSequentially("/c");
    await expect.poll(() => a.page.getByRole("listbox").count()).toBe(1);
    await a.page.keyboard.press("Escape");
    await expect.poll(() => a.page.getByRole("listbox").count()).toBe(0);
    expect(await box.inputValue()).toBe("/c");
    expect(await box.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
  });

  it("a click picks a command and keeps the focus in the box", async () => {
    const a = await open();
    const box = a.page.getByLabel("Message Claude");
    await box.pressSequentially("/re");
    await a.page.getByRole("option", { name: /^\/review/ }).click();
    expect(await box.inputValue()).toBe("/review ");
    expect(await box.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
  });
});
