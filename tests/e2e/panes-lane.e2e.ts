import { afterAll, afterEach, describe, expect, it } from "vitest";
import { canRun, closeBrowser, frame, openApp, type App } from "./harness.js";

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const PICK = `<div class="options">
  <div class="option" data-choice="a"><h3>Plain</h3></div>
  <div class="option" data-choice="b"><h3>Split</h3></div>
</div>`;
const TOKENS = `<style data-tokens>:root{ --accent: #2b6cb0; /* color */ --radius: 6px; /* length */ }</style>
<style>.wf-b{ background:var(--accent); border-radius:var(--radius); color:#fff; padding:8px }</style>
<div class="options"><div class="option" data-choice="a"><h3>A</h3><span class="wf-b" id="btn">Save</span></div></div>`;

/** The focused element's aria-label, or its text. */
const focusedName = (a: App) => a.page.evaluate<string | null>(`document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? null`);
const checked = (a: App, group: string) => a.page.getByRole("radiogroup", { name: group }).locator("[role=radio]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-checked")));

/** Two screens waiting: the first one touched, so the second goes to the Inbox. */
async function twoScreens(a: App) {
  void a.hub.screens.show("first.html", PICK);
  await frame(a.page).getByText("Split").click();
  await a.page.waitForTimeout(200);
  void a.hub.screens.show("second.html", PICK, undefined, { asker: { kind: "subagent", id: "t1", label: "Explore the header" } });
  await expect.poll(() => a.page.getByRole("button", { name: "Inbox" }).count()).toBe(1);
}

describe.skipIf(!canRun)("end to end: pane popovers, question options and the view bar", () => {
  it("Inbox: the I key opens and closes it, Escape closes it back onto the button, a click into the screen closes it", async () => {
    app = await openApp();
    const { page } = app;
    await twoScreens(app);
    const trigger = page.getByRole("button", { name: "Inbox" });
    const list = page.getByRole("dialog", { name: "Screens waiting for you" });
    // The controlled `open` follows the key, with the focus on the page rather than in a field.
    await page.evaluate(`document.activeElement?.blur()`);
    await page.keyboard.press("i");
    await expect.poll(() => list.count()).toBe(1);
    await expect.poll(() => page.locator(".inbox-list li").count()).toBe(2);
    await page.keyboard.press("i");
    await expect.poll(() => list.count()).toBe(0);

    await trigger.click();
    await expect.poll(() => list.count()).toBe(1);
    await page.keyboard.press("Escape");
    await expect.poll(() => list.count()).toBe(0);
    expect(await focusedName(app)).toBe("Inbox");

    // Click into the screen iframe: focus leaves the page, and the popover goes with it.
    await trigger.click();
    await expect.poll(() => list.count()).toBe(1);
    await frame(page).getByText("Plain").click();
    await expect.poll(() => list.count()).toBe(0);
  });

  it("Tokens: Escape closes it onto its button (the old panel had no Escape); a click outside or into the screen closes it", async () => {
    app = await openApp();
    const { hub, page } = app;
    void hub.screens.show("look.html", TOKENS);
    await frame(page).locator("#btn").waitFor();
    const trigger = page.getByRole("button", { name: "Tokens" });
    const panel = page.getByRole("dialog", { name: "Design tokens" });
    await trigger.click();
    await expect.poll(() => panel.count()).toBe(1);
    await page.getByLabel("--radius value").fill("12");
    await expect.poll(() => frame(page).locator("#btn").evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { borderTopLeftRadius: string } }).getComputedStyle(el).borderTopLeftRadius)).toBe("12px");
    await page.keyboard.press("Escape");
    await expect.poll(() => panel.count()).toBe(0);
    expect(await focusedName(app)).toContain("Tokens");

    await page.getByRole("button", { name: /^Tokens/ }).click();
    await expect.poll(() => panel.count()).toBe(1);
    await frame(page).getByText("A", { exact: true }).click();
    await expect.poll(() => panel.count()).toBe(0);

    await page.getByRole("button", { name: /^Tokens/ }).click();
    await expect.poll(() => panel.count()).toBe(1);
    await page.mouse.click(300, 600);
    await expect.poll(() => panel.count()).toBe(0);
  });

  it("Question: options are one radio group with working previews; the popover survives focus in the screen and a fold", async () => {
    app = await openApp();
    const { hub, page } = app;
    void hub.screens.show("first.html", PICK);
    await frame(page).getByText("Plain").waitFor();
    const answer = hub.cards.canUseTool(
      "AskUserQuestion",
      {
        questions: [
          {
            question: "Which empty state?",
            header: "Empty state",
            multiSelect: false,
            options: [
              { label: "Illustration", description: "A friendly picture", preview: "<p>preview-one</p>" },
              { label: "Checklist", description: "Three steps", preview: "<p>preview-two</p>" },
            ],
          },
        ],
      },
      { signal: new AbortController().signal, toolUseID: "t1" } as never,
    );
    const stub = page.getByRole("button", { name: /Question 1 of 1/ });
    const dialog = page.getByRole("dialog", { name: "Question" });
    await expect.poll(() => dialog.count()).toBe(1);
    // The preview iframes render their markup (sandboxed, no permissions).
    await expect.poll(() => page.frameLocator('iframe[title="Preview: Illustration"]').getByText("preview-one").count()).toBe(1);
    await expect.poll(() => page.frameLocator('iframe[title="Preview: Checklist"]').getByText("preview-two").count()).toBe(1);
    expect(await page.locator('iframe[title="Preview: Checklist"]').getAttribute("sandbox")).toBe("");

    // Arrow keys move between the options and pick them.
    expect(await checked(app, "Empty state")).toEqual(["false", "false"]);
    await page.getByRole("radio", { name: /Illustration/ }).focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => checked(app!, "Empty state")).toEqual(["false", "true"]);
    expect(await focusedName(app)).toContain("Checklist");

    // Focus into the screen and a click on it (below the popover, which covers the top of it): the question stays.
    await page.locator("iframe.screen-frame").click({ position: { x: 60, y: 560 } });
    await page.waitForFunction(`document.activeElement?.tagName === "IFRAME"`);
    await page.waitForTimeout(300);
    expect(await dialog.count()).toBe(1);

    // Escape folds it into the stub, and the pick is still there when the stub opens it again.
    await page.getByRole("radio", { name: /Checklist/ }).focus();
    await page.keyboard.press("Escape");
    await expect.poll(() => dialog.count()).toBe(0);
    expect(await stub.getAttribute("aria-expanded")).toBe("false");
    expect(await focusedName(app)).toContain("Question 1 of 1");
    await stub.click();
    await expect.poll(() => dialog.count()).toBe(1);
    expect(await checked(app, "Empty state")).toEqual(["false", "true"]);

    // × folds it too; Answer sends the pick.
    await page.getByRole("button", { name: "Hide the question" }).click();
    await expect.poll(() => dialog.count()).toBe(0);
    await stub.click();
    await page.getByRole("button", { name: "Answer", exact: true }).click();
    const r = await answer;
    expect(r).toMatchObject({ behavior: "allow", updatedInput: { answers: { "Which empty state?": "Checklist" } } });
  });

  it("view bar: one tab stop per group, arrows inside it, tools and widths pick as they move", async () => {
    app = await openApp();
    const { hub, page } = app;
    void hub.screens.show("first.html", PICK);
    await frame(page).getByText("Plain").waitFor();
    const bar = page.getByRole("toolbar", { name: "View" });
    // The toolbar's own items (zoom, Dark) share one tab stop.
    const stops = () => bar.locator("[data-slot=toolbar-button]").evaluateAll((els) => els.filter((e) => e.getAttribute("tabindex") === "0").length);
    expect(await stops()).toBe(1);
    // Widths: one group; the arrow key moves and picks, and the frame follows.
    await bar.getByRole("radio", { name: "Fit" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => checked(app!, "Viewport width")).toEqual(["false", "true", "false", "false"]);
    await expect.poll(() => page.locator("iframe.screen-frame").evaluate((el) => (el as unknown as { getBoundingClientRect(): { width: number } }).getBoundingClientRect().width)).toBe(360);

    // Zoom: the arrow keys move inside the group, Enter presses.
    await bar.getByRole("button", { name: "Zoom out" }).focus();
    await page.keyboard.press("ArrowRight");
    expect(await focusedName(app)).toBe("Reset zoom (now 100%)");
    await page.keyboard.press("ArrowRight");
    expect(await focusedName(app)).toBe("Zoom in");
    await page.keyboard.press("Enter");
    await expect.poll(() => bar.getByRole("button", { name: "Reset zoom (now 110%)" }).count()).toBe(1);

    // Draw tools appear in Draw mode: Box, Pen, Arrow, with the arrows moving between them.
    await page.getByRole("button", { name: "▭ Draw" }).click();
    expect(await checked(app, "Drawing tool")).toEqual(["true", "false", "false"]);
    await page.getByRole("radio", { name: "▭ Box" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => checked(app!, "Drawing tool")).toEqual(["false", "true", "false"]);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => checked(app!, "Drawing tool")).toEqual(["false", "false", "true"]);
    // Each tool shows its key, as the last child of its button.
    expect(await page.getByRole("radio", { name: "↗ Arrow", exact: true }).evaluate((el) => el.lastElementChild?.className)).toBe("kbd");
  });
});
