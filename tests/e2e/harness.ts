import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { newSecret } from "../../src/server/http/auth.js";
import { CompareBrowser, resolveChrome, type ShootFn } from "../../src/server/screens/browser.js";
import { AppServer } from "../../src/server/http/http.js";
import { Hub, type HubOptions } from "../../src/server/session/hub.js";
import { diffScreens } from "../../src/server/screens/screen-diff.js";
import { cliShow } from "../../src/server/screens/cli-show.js";
import { cropDrawings } from "../../src/server/screens/drawings.js";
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
  const hub = new Hub({ files, context: { cwd: tempDir(), forkOf: null, sessionId: null }, screenUrl: (id) => server!.screenUrl(id), headSha: async () => null, ...opts });
  // `vc show`'s route as main.ts wires it, minus the drawing crops and the idle watch.
  const cli = app.cliToken
    ? { token: app.cliToken, pid: process.pid, handle: (body: unknown, signal: AbortSignal) => cliShow({ broker: hub.screens, files, notice: (t) => hub.notice(t), stopped: () => hub.isStopped }, body, signal) }
    : undefined;
  server = new AppServer({ hub, screenCap: newSecret(), webDist: join(ROOT, "dist", "web"), runtimeDist: join(ROOT, "dist", "runtime"), ...(cli ? { cliShow: cli } : {}) });
  await server.listen(0);
  const shots = new CompareBrowser(
    () => CHROME,
    () => ({ reservedOrigins: server!.ports.map((p) => `http://127.0.0.1:${p}`), mockupPrefix: server!.capPrefix }),
  );
  hub.configure({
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
  });
  // The Live pane as main.ts wires it; the origin card is answered by `askOrigin` (allow by default).
  hub.live.configure({
    proxy: server.live,
    reservedPorts: () => server!.ports,
    askOrigin: async () => true,
    crop: (url, shapes) => cropDrawings({ shoot: shots.shoot, screenUrl: () => url, dir: files.dir, kind: "page" }, "live.html", shapes),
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
