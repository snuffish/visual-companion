import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { SubagentInfo } from "../../src/shared/protocol.js";
import { canRun, closeBrowser, fromMore, openApp, shotsDir, type App } from "./harness.js";

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const agent: SubagentInfo = {
  id: "task1",
  toolUseId: "call1",
  parentId: null,
  description: "Find auth code",
  agentType: "Explore",
  prompt: "Look for the login flow",
  status: "running",
  background: false,
  startedAt: Date.now() - 5000,
  endedAt: null,
  tokens: 1500,
  toolUses: 1,
  summary: null,
  result: null,
  steps: [{ kind: "text", text: "Searching the repo" }],
  droppedSteps: 0,
};

/** The accessible name of the focused element, or its text. */
const focusedName = (a: App) => a.page.evaluate<string | null>(`document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? null`);

// ui-sdk's Tabs and Dialog move focus and read real keys, which jsdom does not do.
describe.skipIf(!canRun)("end to end: the chat's tabs and dialogs", () => {
  it("the preview's tabs move by arrow keys; Escape closes it and focus returns to its Preview button", async () => {
    app = await openApp();
    const { page } = app;
    app.hub.reset({ cwd: "/r", forkOf: null, sessionId: null }, [
      { id: "m1", role: "assistant", parts: [{ type: "text", content: "Here:\n\n```md\n# Heading\n\nSome text.\n```\n" }] } as never,
    ]);
    // A reset starts a new session: until it is ready the connecting overlay covers the chat.
    app.hub.setAuth("subscription");
    const trigger = page.locator(".code-actions").getByRole("button", { name: "Preview" });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "File preview" });
    await expect.poll(() => dialog.count()).toBe(1);
    const preview = dialog.getByRole("tab", { name: "Preview" });
    const code = dialog.getByRole("tab", { name: "Code" });
    expect(await preview.getAttribute("aria-selected")).toBe("true");
    await preview.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => code.getAttribute("aria-selected")).toBe("true");
    expect(await dialog.locator(".code-preview-src").textContent()).toBe("# Heading\n\nSome text.");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => preview.getAttribute("aria-selected")).toBe("true");
    await page.keyboard.press("Escape");
    await expect.poll(() => dialog.count()).toBe(0);
    await expect.poll(() => trigger.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
  });

  it("a click on a message's image opens it at full size; Escape closes it and focus returns to the thumbnail", async () => {
    app = await openApp();
    const { page } = app;
    // An 800×500 PNG: the thumbnail caps it at 160×120, the viewer shows it as it is.
    const png = await page.evaluate<string>(`(() => {
      const c = document.createElement("canvas");
      c.width = 800;
      c.height = 500;
      c.getContext("2d").fillRect(0, 0, 800, 500);
      return c.toDataURL("image/png").split(",")[1];
    })()`);
    app.hub.reset({ cwd: "/r", forkOf: null, sessionId: null }, [
      { id: "u1", role: "user", parts: [{ type: "image", source: { type: "data", mimeType: "image/png", value: png } }, { type: "text", content: "look" }] } as never,
    ]);
    app.hub.setAuth("subscription");
    const thumb = page.getByRole("button", { name: "View Image 1" });
    expect((await thumb.locator("img").boundingBox())!.width).toBeLessThanOrEqual(160);
    await thumb.click();
    const dialog = page.getByRole("dialog", { name: "Image 1" });
    await expect.poll(() => dialog.count()).toBe(1);
    expect((await dialog.locator("img").boundingBox())!.width).toBe(800);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "image-viewer.png") });
    await page.keyboard.press("Escape");
    await expect.poll(() => dialog.count()).toBe(0);
    await expect.poll(() => thumb.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
  });

  it("a pasted image's thumbnail opens the viewer too, and its × still sits in the corner", async () => {
    app = await openApp();
    const { page } = app;
    const box = page.getByPlaceholder("Message Claude…");
    await box.click();
    // A 600×400 PNG pasted into the focused message box.
    await page.evaluate(`(async () => {
      const c = document.createElement("canvas");
      c.width = 600;
      c.height = 400;
      c.getContext("2d").fillRect(0, 0, 600, 400);
      const blob = await new Promise((r) => c.toBlob(r, "image/png"));
      const data = new DataTransfer();
      data.items.add(new File([blob], "shot.png", { type: "image/png" }));
      document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    const thumb = page.getByRole("button", { name: "View Pasted image 1" });
    await expect.poll(() => thumb.count()).toBe(1);
    const t = (await page.locator(".thumb").boundingBox())!;
    const x = (await page.getByRole("button", { name: "Remove image 1" }).boundingBox())!;
    expect(t.width).toBe(56);
    expect(x.width).toBe(18);
    expect(x.x + x.width).toBeLessThanOrEqual(t.x + t.width);
    if (shotsDir) await page.locator(".compose").screenshot({ path: join(shotsDir, "composer-thumb.png") });
    await thumb.click();
    const dialog = page.getByRole("dialog", { name: "Pasted image 1" });
    await expect.poll(() => dialog.count()).toBe(1);
    expect((await dialog.locator("img").boundingBox())!.width).toBe(600);
    await page.keyboard.press("Escape");
    await expect.poll(() => dialog.count()).toBe(0);
  });

  it("on desktop, with no top bar, the Subagents viewer and History start at the window's top edge", async () => {
    app = await openApp();
    const { page } = app;
    app.hub.updateSubagent(agent);
    await page.getByRole("button", { name: /1 agent running/ }).click();
    const panel = page.locator(".history.subagents");
    await expect.poll(() => panel.count()).toBe(1);
    expect(await page.locator(".app > .bar").count()).toBe(0);
    expect((await panel.boundingBox())!.y).toBe(0);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "subagents-desktop.png") });
    await page.keyboard.press("Escape");
    await fromMore(page, /History/);
    const history = page.getByRole("dialog", { name: "History" });
    await expect.poll(() => history.count()).toBe(1);
    expect((await history.boundingBox())!.y).toBe(0);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "history-desktop.png") });
  });

  it("Escape closes the Subagents viewer and focus returns to the bar", async () => {
    app = await openApp();
    const { page } = app;
    app.hub.updateSubagent(agent);
    const bar = page.getByRole("button", { name: /1 agent running/ });
    await bar.click();
    const dialog = page.getByRole("dialog", { name: "Subagents" });
    await expect.poll(() => dialog.count()).toBe(1);
    expect(await dialog.getByText("Searching the repo").count()).toBe(1);
    await page.keyboard.press("Escape");
    await expect.poll(() => dialog.count()).toBe(0);
    await expect.poll(() => bar.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
    expect(await focusedName(app)).toContain("Explore");
  });
});
