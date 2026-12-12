import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Page } from "playwright-core";
import { canRun, closeBrowser, frame, openApp, type App } from "./harness.js";

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

/** Three options, each a wide mockup: a fixed-width list beside a detail that needs room, as a docked panel does. */
const mock = (k: string) => `<div class="option" data-choice="${k}"><div class="letter">${k.toUpperCase()}</div><div class="content">
  <h3>Option ${k}</h3><p>A docked panel.</p>
  <div class="wf-mock" style="display:flex;gap:12px;background:#1f2937;color:#ddd;padding:8px">
    <div class="wf-list" style="width:220px;flex:none">notes</div><div class="wf-detail" style="flex:1;min-width:360px">the selected note</div>
  </div>
</div></div>`;
const SCREEN = (attr = "") => `<h2>Panels</h2><div class="options"${attr}>${mock("a")}${mock("b")}${mock("c")}</div>`;

const segment = (page: Page, name: "Rows" | "Columns" | "Scaled") => page.getByRole("toolbar", { name: "View" }).getByText(name, { exact: true });
const on = async (page: Page, name: "Rows" | "Columns" | "Scaled") => ((await segment(page, name).getAttribute("class")) ?? "").includes("mode-on");

/** Each option's top, and per option whether its mockup's list and detail sit side by side and inside the option. */
const geometry = (page: Page) =>
  frame(page)
    .locator(".option")
    .evaluateAll((els) =>
      els.map((el) => {
        const box = el.getBoundingClientRect();
        const list = el.querySelector(".wf-list")!.getBoundingClientRect();
        const detail = el.querySelector(".wf-detail")!.getBoundingClientRect();
        return {
          top: Math.round(box.top),
          sideBySide: Math.abs(list.top - detail.top) < 2 && detail.left >= list.right,
          // The mockup's last part ends inside the option: nothing spills past the card's edge.
          inside: detail.right <= box.right + 1,
          zoom: (el.querySelector(".wf-mock") as unknown as { style: { zoom: string } }).style.zoom,
          h3: parseFloat((globalThis as unknown as { getComputedStyle(e: unknown): { fontSize: string } }).getComputedStyle(el.querySelector("h3")).fontSize),
        };
      }),
    );

const htmlClass = async (page: Page) => (await frame(page).locator("html").getAttribute("class")) ?? "";

describe.skipIf(!canRun)("end to end: options layout (Rows, Columns, Scaled)", () => {
  it("Scaled keeps each mockup's row layout inside its column; Columns sits them side by side; Rows puts the screen back; the pick is remembered", async () => {
    app = await openApp();
    const { hub, page } = app;
    void hub.screens.show("panels.html", SCREEN());
    await frame(page).getByText("Option c").waitFor();
    expect(await on(page, "Rows")).toBe(true);
    const rows = await geometry(page);
    expect(rows[0]!.top).toBeLessThan(rows[1]!.top);
    expect(rows.every((o) => o.sideBySide && o.zoom === "")).toBe(true);

    await segment(page, "Columns").click();
    await expect.poll(() => htmlClass(page)).toContain("vc-columns");
    const cols = await geometry(page);
    expect(cols[0]!.top).toBe(cols[1]!.top);
    // Reflowed: the detail's minimum width no longer fits beside the list.
    expect(cols.some((o) => !o.inside)).toBe(true);

    await segment(page, "Scaled").click();
    await expect.poll(async () => (await geometry(page)).every((o) => o.zoom !== "")).toBe(true);
    const scaled = await geometry(page);
    expect(scaled[0]!.top).toBe(scaled[1]!.top);
    for (const o of scaled) {
      expect(o.sideBySide).toBe(true);
      expect(o.inside).toBe(true);
      expect(Number(o.zoom)).toBeLessThan(1);
      expect(o.h3).toBe(rows[0]!.h3);
    }

    // Remembered: a reload opens the screen in Scaled again.
    await page.reload();
    await page.waitForLoadState("networkidle");
    await frame(page).getByText("Option c").waitFor();
    expect(await on(page, "Scaled")).toBe(true);
    await expect.poll(async () => (await geometry(page)).every((o) => o.zoom !== "")).toBe(true);

    await segment(page, "Rows").click();
    await expect.poll(() => htmlClass(page)).not.toContain("vc-columns");
    const back = await geometry(page);
    expect(back.every((o) => o.zoom === "" && o.sideBySide)).toBe(true);
    expect(back[0]!.top).toBeLessThan(back[1]!.top);
  });

  it("a screen with data-layout opens in it without changing the user's own pick for other screens", async () => {
    app = await openApp();
    const { hub, page } = app;
    void hub.screens.show("asks.html", SCREEN(` data-layout="scaled"`));
    await frame(page).getByText("Option c").waitFor();
    await expect.poll(() => on(page, "Scaled")).toBe(true);
    await expect.poll(async () => (await geometry(page)).every((o) => o.zoom !== "" && o.inside)).toBe(true);

    void hub.screens.show("plain.html", SCREEN());
    await expect.poll(() => page.locator(".pane-file").first().textContent()).toBe("plain.html");
    await frame(page).getByText("Option c").waitFor();
    await expect.poll(() => on(page, "Rows")).toBe(true);
    expect(await htmlClass(page)).not.toContain("vc-columns");
  });
});
