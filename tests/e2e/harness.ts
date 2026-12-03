import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { newSecret } from "../../server/auth.js";
import { CompareBrowser, resolveChrome, type ShootFn } from "../../server/browser.js";
import { AppServer } from "../../server/http.js";
import { Hub, type HubOptions } from "../../server/hub.js";
import { diffScreens } from "../../server/screen-diff.js";
import { SessionFiles } from "../../server/session-files.js";
import { tempDir } from "../server/helpers.js";

export const ROOT = join(import.meta.dirname, "..", "..");
const BUILT = existsSync(join(ROOT, "web", "dist", "index.html")) && existsSync(join(ROOT, "web", "dist", "runtime", "runtime.js"));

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
export async function openApp(opts: Partial<HubOptions> = {}): Promise<App> {
  const files = new SessionFiles(tempDir("vc-e2e-"), "e2e");
  let server: AppServer | null = null;
  const hub = new Hub({ files, context: { cwd: tempDir(), forkOf: null, sessionId: null }, screenUrl: (id) => server!.screenUrl(id), headSha: async () => null, ...opts });
  server = new AppServer({ hub, key: newSecret(), screenCap: newSecret(), webDist: join(ROOT, "web", "dist"), contentDir: files.content });
  await server.listen(0);
  const shots = new CompareBrowser(
    () => CHROME,
    () => ({ reservedOrigins: server!.ports.map((p) => `http://127.0.0.1:${p}`), mockupPrefix: server!.capPrefix }),
  );
  hub.configure({
    frameCss: () => server!.frameCss(),
    diffScreens: (before, after, width) => diffScreens({ shoot: shots.shoot, mockupUrl: (id) => (hub.screens.html(id) === null ? null : server!.screenUrl(id)) }, before, after, width),
  });
  hub.setAuth("subscription");
  hub.attachAgent({ sessionId: null, isClosed: false, send: () => {}, interrupt: async () => {}, close: () => {} } as never);
  const page = await (await browser()).newPage({ viewport: { width: 1280, height: 860 } });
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
