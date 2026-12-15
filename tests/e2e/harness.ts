import { execFileSync } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, afterEach } from "vitest";
import { newSecret } from "../../src/server/http/auth.js";
import { CompareBrowser, resolveChrome, type ShootFn } from "../../src/server/screens/browser.js";
import { AppServer } from "../../src/server/http/http.js";
import { Hub, type HubOptions } from "../../src/server/session/hub.js";
import { diffScreens } from "../../src/server/screens/screen-diff.js";
import { cliShow } from "../../src/server/screens/cli-show.js";
import { cropDrawings } from "../../src/server/screens/drawings.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
import { SessionFiles } from "../../src/server/session/session-files.js";
import { tempDir } from "../server/helpers.js";

export const ROOT = join(import.meta.dirname, "..", "..");
const BUILT = existsSync(join(ROOT, "dist", "web", "index.html")) && existsSync(join(ROOT, "dist", "runtime", "runtime.js"));

/** The Chrome the end-to-end tests drive; null skips them locally. In CI a missing Chrome or build is an error. */
export const CHROME = resolveChrome(process.env);
if (process.env.CI && (!CHROME || !BUILT)) throw new Error(`End-to-end tests need ${CHROME ? "" : "Chrome (set VC_CHROME) "}${BUILT ? "" : "a build (npm run build)"}`);
export const canRun = Boolean(CHROME && BUILT);

let shared: Browser | null = null;
export async function browser(): Promise<Browser> {
  shared ??= await chromium.launch({ executablePath: CHROME!, headless: true });
  return shared;
}
export async function closeBrowser(): Promise<void> {
  await shared?.close();
  shared = null;
}

export type App = { hub: Hub; files: SessionFiles; server: AppServer; page: Page; shoot: ShootFn; close: () => Promise<void> };

/**
 * The real app on canned data: AppServer, Hub and the built web client, with no Claude session. A fake
 * agent stands in, so sends and screens work; the pixel diff uses a real headless browser.
 */
export async function openApp(opts: Partial<HubOptions> = {}, app: { cliToken?: string } = {}): Promise<App> {
  const files = new SessionFiles(tempDir("vc-e2e-"), "e2e");
  let server: AppServer | null = null;
  const shots = new CompareBrowser(
    () => CHROME,
    () => ({ reservedOrigins: server!.ports.map((p) => `http://127.0.0.1:${p}`), mockupPrefix: server!.capPrefix }),
  );
  const hub: Hub = new Hub({
    files,
    context: { cwd: tempDir(), forkOf: null, sessionId: null },
    screenUrl: (id) => server!.screenUrl(id),
    headSha: async () => null,
    frameCss: () => server!.frameCss(),
    // The compare view's notes: boxes cropped as show_screen crops them (main.ts `drawings`).
    cropScreen: (file, shapes) => {
      const url = (f: string) => {
        const id = hub.screens.idOf(f);
        return id && hub.screens.html(id) !== null ? server!.screenUrl(id) : null;
      };
      return cropDrawings({ shoot: shots.shoot, screenUrl: url, dir: files.dir }, file, shapes);
    },
    diffScreens: (before, after, width) => diffScreens({ shoot: shots.shoot, mockupUrl: (id) => (hub.screens.html(id) === null ? null : server!.screenUrl(id)) }, before, after, width),
    ...opts,
  });
  // `vc show`'s route as main.ts wires it, minus the drawing crops and the idle watch.
  const cli = app.cliToken
    ? { token: app.cliToken, pid: process.pid, handle: (body: unknown, signal: AbortSignal) => cliShow({ broker: hub.screens, files, notice: (t) => hub.notice(t), stopped: () => hub.isStopped }, body, signal) }
    : undefined;
  server = new AppServer({ hub, screenCap: newSecret(), webDist: join(ROOT, "dist", "web"), runtimeDist: join(ROOT, "dist", "runtime"), ...(cli ? { cliShow: cli } : {}) });
  await server.listen(0);
  // The Live pane as main.ts wires it; the origin card is answered by `askOrigin` (allow by default).
  hub.live.configure({
    proxy: server.live,
    reservedPorts: () => server!.ports,
    askOrigin: async () => true,
    crop: (url, shapes) => cropDrawings({ shoot: shots.shoot, screenUrl: () => url, dir: files.dir, kind: "page" }, "live.html", shapes),
  });
  hub.setAuth("subscription");
  hub.attachAgent({ sessionId: null, isClosed: false, send: () => {}, interrupt: async () => {}, close: () => {} } as never);
  const page = await (await browser()).newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.url);
  await page.waitForLoadState("networkidle");
  return {
    hub,
    files,
    server,
    page,
    shoot: shots.shoot,
    close: async () => {
      await page.close();
      await shots.close();
      hub.stop();
      await server!.close();
    },
  };
}

/** The live screen frame (the first iframe in the pane). */
export const frame = (page: Page) => page.frameLocator("iframe.screen-frame").first();

/**
 * For a test file that opens one app per test: returns the opener, closes the app after each test
 * and the shared browser after the file. Call it at the top level. `cleanup` runs first after each test.
 */
export function appPerTest(cleanup?: () => void): (opts?: Partial<HubOptions>) => Promise<App> {
  let app: App | null = null;
  afterEach(async () => {
    cleanup?.();
    await app?.close();
    app = null;
  });
  afterAll(closeBrowser);
  return async (opts) => (app = await openApp(opts));
}

/** git in `cwd` with a throwaway committer. */
export const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });

/** `fixture` in a fresh repository with one commit; `filter` leaves paths out of the copy. */
export function fixtureRepo(prefix: string, fixture: string, message: string, filter?: (src: string) => boolean): string {
  const dir = tempDir(prefix);
  cpSync(fixture, dir, { recursive: true, ...(filter ? { filter } : {}) });
  git(dir, "init", "-q");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", message);
  return dir;
}

/** VC_SHOTS_DIR=<dir> makes the skill e2e tests save screenshots there. */
export const shotsDir = process.env.VC_SHOTS_DIR;

/** The picks of a screen the user sent; throws when it closed any other way. */
export async function sent(p: Promise<ScreenOutcome>) {
  const o = await p;
  if (o.status !== "sent") throw new Error(`screen ${o.status}`);
  return o.result;
}

/** Clicks the pane's Send to Claude. */
export const send = (a: App) => a.page.getByRole("button", { name: "Send to Claude" }).click();

/** The rail strip's ⋯ menu (the drawer header has a second one while the drawer is open). */
export const moreButton = (page: Page) => page.getByRole("button", { name: "More" }).first();

/** Opens an item of the ⋯ menu, such as History or Export. */
export async function fromMore(page: Page, item: RegExp | string): Promise<void> {
  await moreButton(page).click();
  await page.getByRole("button", { name: item }).click();
}

/** Opens the chat drawer if it is closed (it closes when a screen arrives). */
export async function openDrawer(page: Page): Promise<void> {
  if (await page.locator(".body.max").count()) await page.locator(".strip-chat").click();
  await page.locator(".body:not(.max)").waitFor();
}
