import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { SubagentInfo } from "../../src/shared/protocol.js";
import { canRun, closeBrowser, openApp, type App } from "./harness.js";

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
