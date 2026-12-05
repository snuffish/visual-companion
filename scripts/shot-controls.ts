/**
 * Before/after pictures of the web client's controls, for the ui-sdk migration PRs.
 * Runs the real server and web client on an empty session in headless Chrome and writes one PNG per
 * control to .cache/shots/<label>/.
 *
 *   npm run build && npm run shots -- before     (on main)
 *   npm run build && npm run shots -- after      (on the branch)
 *
 * A control that is not on the page (it needs session data) is skipped with a note.
 * Set CHROME to the browser binary when it is not /usr/bin/google-chrome-stable.
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright-core";
import { newSecret } from "../src/server/http/auth.js";
import { AppServer } from "../src/server/http/http.js";
import { Hub } from "../src/server/session/hub.js";
import { SessionFiles } from "../src/server/session/session-files.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const label = process.argv[2] ?? "after";
const out = join(root, ".cache", "shots", label);
mkdirSync(out, { recursive: true });

interface Shot {
  name: string;
  /** Opens the control. Throws, or times out, when it is not on the page. */
  open: (page: Page) => Promise<void>;
  /** The region to capture, in page pixels. Default: the whole viewport. */
  clip?: { x: number; y: number; width: number; height: number };
}

const click = (name: string) => async (page: Page) => {
  await page.getByRole("button", { name }).first().click({ timeout: 1500 });
};

const SHOTS: Shot[] = [
  { name: "page", open: async () => {} },
  { name: "session-menu", open: click("Model, effort and mode"), clip: { x: 440, y: 0, width: 1000, height: 340 } },
  { name: "usage", open: click("Usage and context"), clip: { x: 440, y: 0, width: 1000, height: 340 } },
  { name: "alerts", open: click("Alerts"), clip: { x: 440, y: 0, width: 1000, height: 340 } },
  { name: "shortcuts", open: async (page) => void (await page.keyboard.press("?")) },
];

async function main(): Promise<void> {
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? process.env.VC_CHROME ?? "/usr/bin/google-chrome-stable" });
  const scratch = mkdtempSync(join(tmpdir(), "vc-ctl-shots-"));
  try {
    const files = new SessionFiles(scratch, "controls");
    let server: AppServer | null = null;
    const hub = new Hub({ files, context: { cwd: "~/projects/shop-web", forkOf: null, sessionId: null }, screenUrl: (id) => server!.screenUrl(id) });
    server = new AppServer({ hub, screenCap: newSecret(), webDist: join(root, "dist", "web"), runtimeDist: join(root, "dist", "runtime") });
    hub.configure({ frameCss: () => server!.frameCss() });
    await server.listen(0);
    // A started session: until auth is "subscription" the connecting overlay covers the page.
    hub.setAuth("subscription");
    for (const shot of SHOTS) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
      await page.goto(server.url);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(500);
      try {
        await shot.open(page);
        await page.waitForTimeout(300);
        const path = join(out, `${shot.name}.png`);
        await page.screenshot({ path, clip: shot.clip });
        process.stdout.write(`wrote ${path}\n`);
      } catch {
        process.stdout.write(`skipped ${shot.name}: not on the page\n`);
      }
      await page.close();
    }
    hub.stop();
    await server.close();
  } finally {
    await browser.close();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    process.stderr.write(String(e?.stack ?? e) + "\n");
    process.exit(1);
  },
);
