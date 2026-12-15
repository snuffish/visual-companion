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

describe.skipIf(!canRun)("end to end: notes on the live app", () => {
  it("comment, pick and draw on two pages, then one Send reaches Claude as a chat message with the crop", async () => {
    fx = await fixtureApp();
    app = await openApp();
    const { hub, page } = app;
    const sends: { text: string; images: { mimeType: string; data: string }[] }[] = [];
    hub.attachAgent({ sessionId: null, isClosed: false, send: (text: string, _run?: string, images: { mimeType: string; data: string }[] = []) => sends.push({ text, images }), interrupt: async () => {}, close: () => {} } as never);
    await hub.live.open(fx.url, "user");
    // The user asked for it themselves: the pane opens on L.
    await page.locator("body").press("l");
    const f = live(app);
    await f.locator("h1").waitFor();

    // Comment (C in the pane) on the heading.
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator("h1").click();
    await f.locator(".vc-comment textarea").fill("Make this friendlier");
    // Pick (P pressed inside the app, which has the focus) the Save button: the app gets no click.
    await f.locator(".vc-comment textarea").press("Escape");
    await f.locator(".vc-comment textarea").blur();
    await page.keyboard.press("p");
    await expect.poll(() => page.locator(".pane.live").getByRole("button", { name: /Picking/ }).count()).toBe(1);
    await f.locator(".save").click();
    // Draw a box over the card.
    await page.getByRole("button", { name: /Draw/ }).click();
    const box = (await f.locator(".card").boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + 4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 4, box.y + 60, { steps: 5 });
    await page.mouse.up();
    await f.locator(".vc-box-note textarea").fill("Too much padding");
    await f.locator("body").press("Escape");
    await expect.poll(() => page.locator(".live-queue li").count()).toBe(3);

    // A second page: the notes of the first stay queued, and a pick there joins them.
    await f.locator("#go").click();
    await page.locator(".live-frame").evaluate((el: { src: string }, url: string) => (el.src = url), `${app.server.live.origin}/settings`);
    await f.locator("h1", { hasText: "Settings" }).waitFor();
    await page.getByRole("button", { name: /Pick/ }).click();
    await f.locator("input[name=name]").click();
    await expect.poll(() => page.locator(".live-queue li").count()).toBe(4);
    await expect.poll(() => page.locator(".live-queue").textContent()).toContain("SaveButton.tsx");

    await page.getByLabel("Message about the app").fill("Tidy the settings page");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    // Send waits for the drawn box's crop, a headless Chrome shot: more than expect.poll's 1 s default allows on a slower runner.
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1);
    const { text, images } = sends[0]!;
    expect(text).toContain(`on their running app at ${fx.origin}`);
    expect(text).toContain("Tidy the settings page");
    expect(text).toContain(`1. Comment on ${fx.url}: "Make this friendlier"`);
    expect(text).toContain("source hint: src/pages/Home.tsx:12:5 (from data-source)");
    // Per page: comments, then drawings, then picks.
    expect(text).toMatch(/2\. Boxed an area on .*: "Too much padding"/);
    expect(text).toContain(`3. Picked on ${fx.url}`);
    expect(text).toContain("source hint: src/components/SaveButton.tsx:8:3 (from data-inspector)");
    expect(text).toContain("image 1 below");
    expect(text).toContain(`4. Picked on ${fx.origin}/settings`);
    expect(text).toContain("`body > main > div > label > input`");
    expect(images).toHaveLength(1);
    expect(images[0]!.mimeType).toBe("image/png");
    // The message is in the chat, and the queue and the frame's pins are cleared.
    await expect.poll(() => page.locator(".rail .chat").textContent()).toContain("Tidy the settings page");
    await expect.poll(() => page.locator(".live-queue li").count()).toBe(0);
    // The app never saw the picks as clicks: still on the settings page, its field empty.
    expect(await f.locator("input[name=name]").inputValue()).toBe("");
  });

  it("works with no screen waiting and mid-turn: the agent gets it as a queued message", async () => {
    fx = await fixtureApp();
    app = await openApp();
    const { hub, page } = app;
    const sends: string[] = [];
    hub.attachAgent({ sessionId: null, isClosed: false, send: (text: string) => sends.push(text), interrupt: async () => {}, close: () => {} } as never);
    hub.setBusy(true);
    await hub.live.open(fx.url, "claude");
    const f = live(app);
    await f.locator("h1").waitFor();
    await page.getByRole("button", { name: /Pick/ }).click();
    await f.locator("h1").click();
    // The frame keeps keys held with Ctrl or Cmd to itself, as screen frames do: Send from the pane.
    await page.locator(".pane.live .sfoot").click({ position: { x: 2, y: 2 } });
    await page.keyboard.press("ControlOrMeta+Shift+Enter");
    await expect.poll(() => sends.length).toBe(1);
    expect(sends[0]).toContain("Welcome back");
  });
});
