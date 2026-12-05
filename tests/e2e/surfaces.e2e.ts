import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { VC_CATALOG_ID } from "../../src/shared/surface-catalog.js";
import { canRun, closeBrowser, openApp, type App } from "./harness.js";

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const S = "build";
const create = { version: "1.0", createSurface: { surfaceId: S, catalogId: VC_CATALOG_ID } };
const components = (list: unknown[]) => ({ version: "1.0", updateComponents: { surfaceId: S, components: list } });
const data = (path: string, value: unknown) => ({ version: "1.0", updateDataModel: { surfaceId: S, path, value } });

/** A board Claude keeps current while it works: steps to tick, an order to set, a note, and Send. */
const BOARD = [
  create,
  components([
    { id: "root", component: "Column", children: ["title", "rec", "steps", "rank", "note", "send"] },
    { id: "title", component: "Text", text: "## Settings page build" },
    { id: "rec", component: "Recommendation", title: "API first", reason: "The form needs the endpoint to save; the layout can follow.", confidence: "medium" },
    { id: "steps", component: "Column", children: ["s0", "s1"] },
    { id: "s0", component: "CheckBox", label: "Endpoint", value: { "@path": "/steps/0" } },
    { id: "s1", component: "CheckBox", label: "Form", value: { "@path": "/steps/1" } },
    { id: "rank", component: "Rank", label: "Build order", options: [{ label: "API", value: "api" }, { label: "Form", value: "form" }, { label: "Tests", value: "tests" }], value: { "@path": "/order" } },
    { id: "note", component: "TextField", label: "Anything else?", value: { "@path": "/note" } },
    { id: "send", component: "Button", variant: "primary", child: "send_label", action: { event: { name: "submit", context: { order: { "@path": "/order" }, note: { "@path": "/note" } } } } },
    { id: "send_label", component: "Text", text: "Send to Claude" },
  ]),
  data("/", { steps: [false, false], order: ["api", "form", "tests"], note: "" }),
];

describe.skipIf(!canRun)("end to end: A2UI surfaces (experimental)", () => {
  it("shows a surface in the app, keeps the user's input through an update, and a Button reaches Claude", async () => {
    app = await openApp();
    const { hub, page } = app;
    const sends: string[] = [];
    hub.attachAgent({ sessionId: null, isClosed: false, send: (text: string) => sends.push(text), interrupt: async () => {}, close: () => {} } as never);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    hub.surfaces.show({ title: "Build", messages: BOARD });
    const pane = page.locator(".pane.surfaces");
    await expect.poll(() => pane.getByText("My recommendation: API first.").count()).toBe(1);

    // The user reorders and types; then Claude ticks a step: one path changes, the rest stays.
    await pane.getByRole("button", { name: "Move API down" }).click();
    await pane.getByRole("textbox", { name: "Anything else?" }).fill("Keep the old URL");
    hub.surfaces.update({ messages: [data("/steps/0", true)] });
    await expect.poll(() => pane.getByRole("checkbox", { name: "Endpoint" }).isChecked()).toBe(true);
    await expect.poll(() => pane.locator(".sf-rank-label").allTextContents()).toEqual(["Form", "API", "Tests"]);
    await expect.poll(() => pane.getByRole("textbox", { name: "Anything else?" }).inputValue()).toBe("Keep the old URL");

    // VC_E2E_SHOTS=<folder>: a screenshot of the pane, to look at.
    if (process.env.VC_E2E_SHOTS) await page.screenshot({ path: join(process.env.VC_E2E_SHOTS, "surfaces.png") });

    await pane.getByRole("button", { name: "Send to Claude" }).click();
    await expect.poll(() => sends.length).toBe(1);
    expect(sends[0]).toContain('The user pressed "submit" (component send) on the surface "Build" (build)');
    expect(sends[0]).toMatch(/"order": \[\s*"form",\s*"api",\s*"tests"\s*\]/);
    expect(sends[0]).toContain('"note": "Keep the old URL"');
    await expect.poll(() => pane.locator(".sf-sent").textContent()).toBe("Sent to Claude.");

    // A reload replays the server's log: the surface comes back as Claude last set it.
    await page.reload();
    await expect.poll(() => page.locator(".pane.surfaces").getByRole("checkbox", { name: "Endpoint" }).isChecked()).toBe(true);
    // Close: gone in the tab, nothing to Claude.
    await page.locator(".pane.surfaces").getByRole("button", { name: "× Close surface" }).click();
    await expect.poll(() => hub.surfaces.all().length).toBe(0);
    await expect.poll(() => page.locator(".pane.surfaces").count()).toBe(0);
    expect(sends).toHaveLength(1);
    expect(errors).toEqual([]);
  });
});
