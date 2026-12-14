import { existsSync } from "node:fs";
import type { Browser as PwBrowser, BrowserContext, Page } from "playwright-core";

/** Where Chrome or Chromium usually lives; `playwright-core` brings no browser of its own. */
export const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
  "/opt/pw-browsers/chromium",
];

/** `VC_CHROME`, then `CHROME`, then the first known path that exists; null when there is none. */
export function resolveChrome(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync): string | null {
  for (const v of [env.VC_CHROME, env.CHROME]) if (v) return v;
  return CHROME_PATHS.find((p) => exists(p)) ?? null;
}

export const NO_BROWSER =
  "No Chrome or Chromium found for compare_screen. Install Chrome, or set VC_CHROME to the browser's executable and restart vc.";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * What a page in the compare browser may load. `page`: only loopback, never the app's own ports.
 * `mockup`: the screen origin, under the screen cap prefix only, and nothing else.
 */
export type ShotKind = "mockup" | "page";
export type RequestPolicy = { reservedOrigins: string[]; mockupPrefix: string };

export function requestAllowed(raw: string, kind: ShotKind, policy: RequestPolicy): boolean {
  if (raw.startsWith("data:") || raw.startsWith("blob:")) return true;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (kind === "mockup") return raw.startsWith(policy.mockupPrefix);
  if (u.protocol !== "http:" && u.protocol !== "https:" && u.protocol !== "ws:" && u.protocol !== "wss:") return false;
  if (u.username || u.password || !LOOPBACK.has(u.hostname)) return false;
  const origin = `${u.protocol === "wss:" ? "https:" : u.protocol === "ws:" ? "http:" : u.protocol}//${u.host}`;
  return !policy.reservedOrigins.some((o) => sameOrigin(o, origin));
}

/** localhost and 127.0.0.1 on one port are one server. */
function sameOrigin(a: string, b: string): boolean {
  const norm = (o: string) => {
    const u = new URL(o);
    return `${u.protocol}//${LOOPBACK.has(u.hostname) ? "loopback" : u.hostname}:${u.port || (u.protocol === "https:" ? "443" : "80")}`;
  };
  return norm(a) === norm(b);
}

export type Probe = { text: string; luminance: number | null } | null;
/** `fullPage`: the whole scrollable page, not only the first `height` px. */
export type ShotOptions = { width: number; height: number; theme: "light" | "dark"; kind: ShotKind; selectors: string[]; fullPage?: boolean };
export type Shot = { png: Buffer; finalUrl: string; probes: Record<string, Probe> };
export type ShootFn = (url: string, opts: ShotOptions) => Promise<Shot>;

/** Runs in the page: each selector's text and background luminance (0 dark … 1 light). */
const PROBE_SRC = `(selectors) => {
  const lum = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const m = getComputedStyle(e).backgroundColor.match(/[\\d.]+/g);
      if (!m) continue;
      const [r, g, b, a] = m.map(Number);
      if (a === 0) continue;
      const c = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    }
    return null;
  };
  const out = {};
  for (const s of selectors) {
    let el = null;
    try { el = document.querySelector(s); } catch (e) { el = null; }
    out[s] = el ? { text: (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 200), luminance: lum(el) } : null;
  }
  return out;
}`;

/**
 * One headless Chromium per app session, launched on first use. Every request goes through a route
 * that aborts what `requestAllowed` refuses, so a page cannot reach the network, the app or its screens.
 */
export class CompareBrowser {
  private browser: PwBrowser | null = null;
  private context: BrowserContext | null = null;
  private kinds = new WeakMap<Page, ShotKind>();
  private starting: Promise<BrowserContext> | null = null;

  constructor(
    private executable: () => string | null,
    private policy: () => RequestPolicy,
  ) {}

  private async ensure(): Promise<BrowserContext> {
    if (this.context) return this.context;
    this.starting ??= (async () => {
      const exe = this.executable();
      if (!exe) throw new Error(NO_BROWSER);
      const { chromium } = await import("playwright-core");
      let browser: PwBrowser;
      try {
        browser = await chromium.launch({ executablePath: exe, headless: true });
      } catch (e) {
        throw new Error(`Could not start the browser at ${exe}: ${(e as Error).message.split("\n")[0]}. Set VC_CHROME to a working Chrome.`);
      }
      this.browser = browser;
      // Chromium gone (OOM-killed on a heavy shot, crashed): forget it, so the next shot launches a new one.
      browser.on("disconnected", () => {
        if (this.browser !== browser) return;
        this.browser = null;
        this.context = null;
        this.starting = null;
      });
      let ctx: BrowserContext;
      try {
        ctx = await browser.newContext({ deviceScaleFactor: 1, serviceWorkers: "block" });
      } catch (e) {
        await browser.close().catch(() => undefined);
        throw e;
      }
      const kindOf = (page: Page | null | undefined): ShotKind => (page && this.kinds.get(page)) ?? "page";
      await ctx.route("**/*", (route) => {
        let page: Page | null = null;
        try {
          page = route.request().frame().page();
        } catch {
          // a request without a frame: judged as the page's
        }
        return requestAllowed(route.request().url(), kindOf(page), this.policy()) ? route.continue() : route.abort("blockedbyclient");
      });
      await ctx.routeWebSocket(/.*/, (ws) => {
        if (requestAllowed(ws.url(), "page", this.policy())) ws.connectToServer();
        else void ws.close({ code: 1008, reason: "blocked by vc" });
      });
      if (this.browser !== browser) throw new Error("The browser closed while it was starting.");
      this.context = ctx;
      return ctx;
    })();
    try {
      return await this.starting;
    } catch (e) {
      this.starting = null;
      throw e;
    }
  }

  shoot: ShootFn = async (url, opts) => {
    const ctx = await this.ensure();
    const page = await ctx.newPage();
    this.kinds.set(page, opts.kind);
    try {
      await page.setViewportSize({ width: opts.width, height: opts.height });
      await page.emulateMedia({ colorScheme: opts.theme });
      await page.goto(url, { waitUntil: "load", timeout: 20_000 });
      await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
      const finalUrl = page.url();
      const png = await page.screenshot({ type: "png", fullPage: opts.fullPage === true });
      const probes = opts.selectors.length ? ((await page.evaluate(`(${PROBE_SRC})(${JSON.stringify(opts.selectors)})`)) as Record<string, Probe>) : {};
      return { png, finalUrl, probes };
    } finally {
      await page.close().catch(() => undefined);
    }
  };

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    this.context = null;
    this.starting = null;
    await b?.close().catch(() => undefined);
  }
}
