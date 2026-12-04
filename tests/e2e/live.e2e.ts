import { afterAll, afterEach, describe, expect, it } from "vitest";
import { canRun, closeBrowser, openApp, type App } from "./harness.js";
import { fixtureApp, type FixtureApp } from "./fixture-app.js";

let app: App | null = null;
let fx: FixtureApp | null = null;
afterEach(async () => {
  await app?.close();
  await fx?.close();
  app = null;
  fx = null;
});
afterAll(closeBrowser);

const live = (a: App) => a.page.frameLocator("iframe.live-frame");

describe.skipIf(!canRun)("end to end: the Live pane", () => {
  it("frames an app that refuses framing, keeps its CSP working, and forwards its reload socket", async () => {
    fx = await fixtureApp();
    app = await openApp();
    const { hub, page } = app;
    await hub.live.open(fx.url, "claude");
    const f = live(app);
    await expect.poll(() => f.locator("h1").textContent()).toBe("Welcome back");
    // The app's own script ran under its CSP (script-src 'self') and its WebSocket reached the dev server.
    await expect.poll(() => f.locator("body").getAttribute("data-ws")).toBe("open");
    expect(fx.sockets()).toBe(1);
    // The dev server says reload: the page loads again through the proxy.
    fx.reload();
    await expect.poll(() => f.locator(".lead").textContent()).toBe("Load 2");
    // The pane shows the app's own URL, and follows a client-side route change.
    await expect.poll(() => page.locator(".live-page").textContent()).toBe(fx.url);
    await f.locator("#go").click();
    await expect.poll(() => page.locator(".live-page").textContent()).toBe(`${fx.origin}/settings?tab=2`);
    // Dark asks the app for its dark theme.
    await page.getByRole("button", { name: "☾ Dark" }).click();
    await expect.poll(() => f.locator("html").getAttribute("class")).toContain("dark");
  });

  it("a page outside the live origin never talks to the pane, and vc's own ports are refused", async () => {
    fx = await fixtureApp();
    app = await openApp();
    const { hub, server } = app;
    await expect(hub.live.open(`http://127.0.0.1:${server.ports[0]}/`, "user")).rejects.toThrow(/vc's own ports/);
    await expect(hub.live.open(`http://localhost:${server.live.livePort}/`, "user")).rejects.toThrow(/vc's own ports/);
    // Directly on the live port, the app's page is served only to the live origin's own requests.
    const r = await fetch(`${server.live.origin}/`, { headers: { origin: "https://evil.example" } });
    expect(r.status).toBe(403);
  });
});
