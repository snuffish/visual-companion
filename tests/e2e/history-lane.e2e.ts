import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { SessionSummary } from "../../src/shared/protocol.js";
import type { SwitchTarget } from "../../src/server/session/hub-types.js";
import { canRun, closeBrowser, fromMore, moreButton, openApp, type App } from "./harness.js";

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const A = "11111111-2222-3333-4444-555555555555";
const B = "66666666-7777-8888-9999-aaaaaaaaaaaa";
const C = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff";
const now = Date.now();
const sessions: SessionSummary[] = [
  { sessionId: B, title: "Other project work", cwd: "/p/other", lastModified: now - 1000, gitBranch: "feat", screens: 2 },
  { sessionId: A, title: "This one", cwd: "/p/here", lastModified: now - 2000, gitBranch: null, screens: 0 },
  { sessionId: C, title: "Ancient chat", cwd: "/p/here", lastModified: now - 60 * 86_400_000, gitBranch: null, screens: 0 },
];

/** The History panel on three canned sessions; `switched` collects what Fork and continue asks for. */
async function open() {
  const switched: SwitchTarget[] = [];
  app = await openApp({
    history: { list: async () => sessions, preview: async (id) => ({ cwd: "/p", messages: [{ id: "m", role: "user", parts: [{ type: "text", content: `Earlier question in ${id.slice(0, 4)}` }] } as never] }) },
    onSwitch: async (target) => {
      switched.push(target);
    },
  });
  // History is in the ⋯ menu; closing the dialog returns focus to ⋯.
  const trigger = moreButton(app.page);
  await fromMore(app.page, /History/);
  const dialog = app.page.getByRole("dialog", { name: "History" });
  await expect.poll(() => dialog.count()).toBe(1);
  return { page: app.page, dialog, trigger, switched };
}

const focused = (a: App) => a.page.evaluate<string | null>(`document.activeElement?.getAttribute("data-session-id") ?? document.activeElement?.getAttribute("data-group") ?? document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? null`);

// ui-sdk's Tabs, Tree and Dialog move focus and read real keys, which jsdom does not do.
describe.skipIf(!canRun)("end to end: the History dialog", () => {
  it("the tabs move by arrow keys and keep focus on the tab list", async () => {
    const { page, dialog } = await open();
    const sessionsTab = dialog.getByRole("tab", { name: "Sessions" });
    const decisionsTab = dialog.getByRole("tab", { name: "Decisions" });
    expect(await sessionsTab.getAttribute("aria-selected")).toBe("true");
    await sessionsTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => decisionsTab.getAttribute("aria-selected")).toBe("true");
    await expect.poll(() => decisionsTab.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => sessionsTab.getAttribute("aria-selected")).toBe("true");
    await expect.poll(() => sessionsTab.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
  });

  it("the session tree: arrows pick and preview, Left/Right fold, Enter on the picked session forks it", async () => {
    const { page, dialog, switched } = await open();
    const tree = dialog.getByRole("tree", { name: "Sessions" });
    // The search box has focus on open; Down picks the first session without moving focus.
    expect(await focused(app!)).toBe("Search sessions");
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => dialog.locator(".history-preview-title").textContent()).toBe("Other project work");
    expect(await focused(app!)).toBe("Search sessions");
    // Enter in the search box moves into the tree, onto the picked session, and does not fork.
    await page.keyboard.press("Enter");
    await expect.poll(() => focused(app!)).toBe(B);
    expect(switched).toEqual([]);
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => focused(app!)).toBe(A);
    await expect.poll(() => dialog.locator(".history-preview-title").textContent()).toBe("This one");
    // Left goes to the group header, a second Left folds it.
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => focused(app!)).toBe("Today");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => tree.getByRole("treeitem", { name: /Today/ }).first().getAttribute("aria-expanded")).toBe("false");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => focused(app!)).toBe(B);
    // Enter on the picked session continues it.
    await page.keyboard.press("Enter");
    await expect.poll(() => switched).toEqual([{ kind: "fork", sessionId: B }]);
  });

  it("a search narrows the tree; Escape clears it first, then closes and focus returns to ⋯", async () => {
    const { page, dialog, trigger } = await open();
    const box = dialog.getByLabel("Search sessions");
    await box.fill("feat");
    await expect.poll(() => dialog.locator(".history-item").count()).toBe(1);
    // Enter-to-continue keeps working on the filtered list.
    await page.keyboard.press("Enter");
    await expect.poll(() => focused(app!)).toBe(B);
    await page.keyboard.press("Escape");
    await expect.poll(() => box.inputValue()).toBe("");
    expect(await dialog.count()).toBe(1);
    await expect.poll(() => dialog.locator(".history-item").count()).toBe(2);
    await page.keyboard.press("Escape");
    await expect.poll(() => dialog.count()).toBe(0);
    await expect.poll(() => trigger.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
  });

  it("Escape with an empty search closes the dialog and focus returns to ⋯", async () => {
    const { page, dialog, trigger } = await open();
    await page.keyboard.press("Escape");
    await expect.poll(() => dialog.count()).toBe(0);
    await expect.poll(() => trigger.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
  });

  it("Talk only / All is a radio group the arrow keys move", async () => {
    const { page, dialog } = await open();
    await dialog.getByText("Other project work").click();
    const group = dialog.getByRole("radiogroup", { name: "Show" });
    await expect.poll(() => group.count()).toBe(1);
    const talk = group.getByRole("radio", { name: "Talk only" });
    const all = group.getByRole("radio", { name: "All" });
    expect(await talk.getAttribute("aria-checked")).toBe("true");
    await talk.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => all.getAttribute("aria-checked")).toBe("true");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => talk.getAttribute("aria-checked")).toBe("true");
  });
});
