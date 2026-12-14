import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { CompareBrowser, requestAllowed, resolveChrome, type Shot, type ShotOptions } from "../../../src/server/screens/browser.js";
import { compareScreen, type CompareDeps } from "../../../src/server/screens/compare.js";
import { checkLocalUrl } from "../../../src/shared/live-route.js";
import { diffPngs } from "../../../src/server/util/png-diff.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

/** A PNG of `w`×`h`, white, with the left `dark` pixels of each row black. */
function png(w: number, h: number, dark = 0): Buffer {
  const img = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = x < dark ? 0 : 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  return PNG.sync.write(img);
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await tick();
};

function setup(over: Partial<CompareDeps> = {}) {
  const files = new SessionFiles(tempDir(), "s1");
  const hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => `http://127.0.0.1:2/cap/c/${id}`, headSha: async () => null });
  const got: ServerMsg[] = [];
  const tab: Client = { send: (m) => got.push(m) };
  hub.connect(tab);
  const shots: { url: string; opts: ShotOptions }[] = [];
  const deps: CompareDeps = {
    broker: hub.screens,
    contracts: hub.contracts,
    files,
    shoot: async (url, opts): Promise<Shot> => {
      shots.push({ url, opts });
      return { png: png(90, 60, opts.kind === "page" ? 30 : 0), finalUrl: url, probes: Object.fromEntries(opts.selectors.map((s) => [s, { text: "Save", luminance: 0.05 }])) };
    },
    mockupUrl: (id) => `http://127.0.0.1:2/cap/c/${id}`,
    reservedPorts: () => [1, 2],
    approvedOrigins: new Set(["http://localhost:5173"]),
    askOrigin: async () => true,
    head: async () => "abcdef0123456789abcdef0123456789abcdef01",
    ...over,
  };
  return { hub, files, tab, got, deps, shots };
}

async function showMockup(hub: Hub, tab: Client, file = "layout.html") {
  const shown = hub.screens.show(file, "<p>mockup</p>");
  hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: [] } });
  await shown;
}

function agree(hub: Hub, screen = "layout.html") {
  hub.contracts.save({
    screen,
    version: 1,
    state: "built",
    reminded: false,
    file: "contract-layout-1.html",
    rows: [
      { id: "save", region: "Header", label: "Save", look: "dark, filled", content: "", lines: 1, replaces: "", selector: "#save", agreed: true, note: "" },
      { id: "title", region: "Header", label: "Title", look: "light", content: "", lines: 1, replaces: "", agreed: true, note: "" },
    ],
    updatedAt: 0,
  });
}

describe("server/compare.ts URL guard", () => {
  it("accepts http(s) on loopback only", () => {
    for (const ok of ["http://localhost:5173/settings", "https://127.0.0.1:8443/", "http://[::1]:3000/x?y=1", "http://LOCALHOST:80"]) expect(() => checkLocalUrl(ok)).not.toThrow();
    for (const bad of [
      "http://localhost.evil.com/",
      "http://127.0.0.1＠evil.com/",
      "http://127.0.0.1@evil.com/",
      "http://user:pw@localhost:5173/",
      "file:///etc/passwd",
      "data:text/html,<p>x</p>",
      "javascript:alert(1)",
      "ftp://localhost/",
      "http://10.0.0.1/",
      "http://127.0.0.2/",
      "not a url",
    ])
      expect(() => checkLocalUrl(bad), bad).toThrow();
  });

  it("the browser lets a page load loopback only, never vc's ports; the mockup only the cap prefix", () => {
    const policy = { reservedOrigins: ["http://127.0.0.1:4000", "http://127.0.0.1:4001"], mockupPrefix: "http://127.0.0.1:4001/cap/k/" };
    expect(requestAllowed("http://localhost:5173/app.js", "page", policy)).toBe(true);
    expect(requestAllowed("ws://localhost:5173/hmr", "page", policy)).toBe(true);
    expect(requestAllowed("data:image/png;base64,AAAA", "page", policy)).toBe(true);
    expect(requestAllowed("https://cdn.example.com/x.js", "page", policy)).toBe(false);
    expect(requestAllowed("http://localhost:4000/ws", "page", policy)).toBe(false);
    expect(requestAllowed("http://127.0.0.1:4001/cap/k/id", "page", policy)).toBe(false);
    expect(requestAllowed("http://u:p@localhost:5173/", "page", policy)).toBe(false);
    expect(requestAllowed("http://127.0.0.1:4001/cap/k/id", "mockup", policy)).toBe(true);
    expect(requestAllowed("http://127.0.0.1:4001/cap/k/files/a.png", "mockup", policy)).toBe(true);
    expect(requestAllowed("http://localhost:5173/", "mockup", policy)).toBe(false);
  });

  it("finds the browser: VC_CHROME, then CHROME, then known paths", () => {
    expect(resolveChrome({ VC_CHROME: "/a", CHROME: "/b" }, () => false)).toBe("/a");
    expect(resolveChrome({ CHROME: "/b" }, () => false)).toBe("/b");
    expect(resolveChrome({}, (p) => p === "/usr/bin/chromium")).toBe("/usr/bin/chromium");
    expect(resolveChrome({}, () => false)).toBeNull();
  });
});

describe("server/compare.ts diff", () => {
  it("scores identical shots 100% and a dark left third as a third off, by grid column", () => {
    expect(diffPngs(png(90, 60), png(90, 60))).toMatchObject({ percent: 100, grid: [[100, 100, 100], [100, 100, 100], [100, 100, 100]], sizeMismatch: false });
    const d = diffPngs(png(90, 60), png(90, 60, 30));
    expect(d.percent).toBeCloseTo(66.7, 1);
    expect(d.grid.map((r) => r[0])).toEqual([0, 0, 0]);
    expect(d.grid.map((r) => r[2])).toEqual([100, 100, 100]);
  });

  it("cuts shots of different sizes to the size they share", () => {
    const d = diffPngs(png(100, 100), png(90, 80));
    expect(d).toMatchObject({ width: 90, height: 80, sizeMismatch: true, percent: 100 });
    expect(PNG.sync.read(d.diff)).toMatchObject({ width: 90, height: 80 });
  });
});

describe("server/compare.ts compare_screen", () => {
  it("shoots both, writes the PNGs, shows the compare screen, and Approve approves the contract and logs the commit", async () => {
    const { hub, files, tab, deps, shots } = setup();
    await showMockup(hub, tab);
    agree(hub);
    const p = compareScreen(deps, { screen: "layout.html", url: "http://localhost:5173/settings", themes: ["light", "dark"] });
    await until(() => hub.screens.current()?.file === "compare-layout-1.html");
    expect(shots.map((s) => [s.opts.kind, s.opts.theme])).toEqual([["mockup", "light"], ["page", "light"], ["mockup", "dark"], ["page", "dark"]]);
    expect(shots[0]!.url).toBe(`http://127.0.0.1:2/cap/c/${hub.screens.idOf("layout.html")}`);
    expect(shots[0]!.opts).toMatchObject({ width: 1280, height: 900, selectors: ["#save"] });
    expect(hub.contracts.status()).toMatchObject({ state: "compared" });
    const html = hub.screens.html(hub.screens.current()!.id)!;
    expect(html).toContain('name="onion"');
    expect(html).toContain("var(--onion-n");
    expect(html).toContain('src="files/compare-layout-1-1280-light-page.png"');
    expect(html).toContain('data-choice="approve"');
    for (const kind of ["mockup", "page", "diff"]) {
      const path = `${files.content}/compare-layout-1-1280-dark-${kind}.png`;
      expect(existsSync(path)).toBe(true);
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["approve"], message: "ship it" } });
    const r = await p;
    expect(r).toMatchObject({ status: "sent", file: "compare-layout-1.html", approved: true, message: "ship it", rows: [{ id: "save", ok: true }] });
    expect(r.status === "sent" && r.pairs[0]!.percent).toBeCloseTo(66.7, 1);
    expect(hub.contracts.status()).toMatchObject({ state: "approved" });
    const log = readFileSync(files.dir + "/results.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(log.at(-1)).toMatchObject({
      type: "compare-approved",
      screen: "layout.html",
      compare: "compare-layout-1.html",
      head: "abcdef0123456789abcdef0123456789abcdef01",
      path: "/settings",
      widths: [1280],
      themes: ["light", "dark"],
      pairs: [{ width: 1280, theme: "light" }, { width: 1280, theme: "dark" }],
    });
    expect(readFileSync(files.dir + "/decisions.md", "utf8")).toContain("- **Build approved:** at `abcdef012345` (compare-layout-1.html)");
  });

  it("two compares of one mockup at once take different numbers, so neither overwrites the other's shots", async () => {
    const { hub, files, tab, deps } = setup();
    await showMockup(hub, tab);
    const slow = { ...deps, shoot: async (u: string, o: ShotOptions) => (await new Promise((r) => setTimeout(r, 20)), deps.shoot(u, o)) };
    const one = compareScreen(slow, { screen: "layout.html", url: "http://localhost:5173/a" });
    const two = compareScreen(slow, { screen: "layout.html", url: "http://localhost:5173/b" });
    await until(() => existsSync(`${files.content}/compare-layout-1-1280-light-page.png`) && existsSync(`${files.content}/compare-layout-2-1280-light-page.png`));
    // Both screens end without an answer; each kept its own number.
    const settled = Promise.allSettled([one, two]);
    const done = () => Promise.race([settled.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 10))]);
    while (!(await done())) hub.screens.cancel("interrupt");
    const files2 = (await settled).map((r) => (r.status === "fulfilled" ? r.value.file : String(r.reason)));
    expect(files2.sort()).toEqual(["compare-layout-1.html", "compare-layout-2.html"]);
  });

  it("Needs work does not approve", async () => {
    const { hub, tab, deps } = setup();
    await showMockup(hub, tab);
    agree(hub);
    const p = compareScreen(deps, { screen: "layout.html", url: "http://localhost:5173/" });
    await until(() => hub.screens.current()?.file === "compare-layout-1.html");
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["needs-work"] } });
    expect(await p).toMatchObject({ approved: false });
    expect(hub.contracts.status()).toMatchObject({ state: "compared" });
  });

  it("an approve picked on a screen Claude wrote does not approve", async () => {
    const { hub, files, tab } = setup();
    await showMockup(hub, tab);
    agree(hub);
    const shown = hub.screens.show("my-compare.html", '<div class="options"><div class="option" data-choice="approve">Approve</div></div>');
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["approve"] } });
    await shown;
    expect(hub.contracts.status()).toMatchObject({ state: "built" });
    expect(readFileSync(files.dir + "/results.jsonl", "utf8")).not.toContain("compare-approved");
  });

  it("a new origin asks first: allowed once, then no card; denied, nothing is shot", async () => {
    const { hub, tab, got, deps, shots } = setup({ approvedOrigins: new Set(), askOrigin: undefined });
    deps.askOrigin = (origin) => hub.cards.confirm("Compare: screenshot a local page", origin);
    await showMockup(hub, tab);
    const first = compareScreen(deps, { screen: "layout.html", url: "http://localhost:3000/" });
    await until(() => got.some((m) => m.type === "card"));
    const card = got.find((m) => m.type === "card") as Extract<ServerMsg, { type: "card" }>;
    expect(card.card).toMatchObject({ kind: "approval", detail: "http://localhost:3000" });
    expect(shots).toHaveLength(0);
    hub.handle(tab, { type: "answer", id: card.card.id, answer: { decision: "allow" } });
    await until(() => hub.screens.current()?.file === "compare-layout-1.html");
    hub.screens.cancel("interrupt");
    expect(await first).toMatchObject({ status: "cancelled" });

    const cards = got.filter((m) => m.type === "card").length;
    const second = compareScreen(deps, { screen: "layout.html", url: "http://localhost:3000/other" });
    await until(() => hub.screens.current()?.file === "compare-layout-2.html");
    expect(got.filter((m) => m.type === "card")).toHaveLength(cards);
    hub.screens.cancel("interrupt");
    await second;

    const shotCount = shots.length;
    const denied = compareScreen(deps, { screen: "layout.html", url: "http://127.0.0.1:9999/" });
    await until(() => got.filter((m) => m.type === "card").length > cards);
    const next = got.filter((m) => m.type === "card").at(-1) as Extract<ServerMsg, { type: "card" }>;
    hub.handle(tab, { type: "answer", id: next.card.id, answer: { decision: "deny" } });
    await expect(denied).rejects.toThrow(/did not allow/);
    expect(shots).toHaveLength(shotCount);
  });

  it("a redirect off loopback, vc's own port, an unknown or generated screen are errors", async () => {
    const { hub, tab, deps } = setup();
    await showMockup(hub, tab);
    const redirected = { ...deps, shoot: async (_u: string, o: ShotOptions) => ({ png: png(10, 10), finalUrl: o.kind === "page" ? "http://evil.example/" : "x", probes: {} }) };
    await expect(compareScreen(redirected, { screen: "layout.html", url: "http://localhost:5173/" })).rejects.toThrow(/redirected off this machine/);
    expect(hub.screens.current()).toBeNull();
    await expect(compareScreen({ ...deps, approvedOrigins: new Set(["http://localhost:2"]) }, { screen: "layout.html", url: "http://localhost:2/" })).rejects.toThrow(/vc's own/);
    await expect(compareScreen(deps, { screen: "nope.html", url: "http://localhost:5173/" })).rejects.toThrow(/has not been shown/);
    await expect(compareScreen(deps, { screen: "compare-layout-1.html", url: "http://localhost:5173/" })).rejects.toThrow(/mockup/);
    await expect(compareScreen(deps, { screen: "layout.html", url: "http://localhost:5173/", widths: [100] })).rejects.toThrow(/input/);
  });
});

const chrome = resolveChrome();

describe.skipIf(!chrome)("server/browser.ts with a real Chromium", () => {
  it("shoots a loopback page at a fixed size, probes it, and blocks requests off loopback and to vc's ports", async () => {
    const hits: string[] = [];
    const reservedServer = createServer((req, res) => {
      hits.push("reserved:" + req.url);
      res.end();
    });
    await new Promise<void>((r) => reservedServer.listen(0, "127.0.0.1", r));
    const reserved = (reservedServer.address() as AddressInfo).port;
    const server = createServer((req, res) => {
      hits.push(req.url ?? "");
      if (req.url === "/away") {
        res.writeHead(302, { Location: "http://example.invalid/" });
        return res.end();
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<body style="margin:0;background:#fff"><button id="save" style="background:#111;color:#fff">Save</button><img src="http://example.invalid/x.png"><img src="http://127.0.0.1:${reserved}/leak.png"></body>`);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const browser = new CompareBrowser(() => chrome, () => ({ reservedOrigins: [`http://127.0.0.1:${reserved}`], mockupPrefix: `http://127.0.0.1:${reserved}/cap/k/` }));
    try {
      const shot = await browser.shoot(`http://localhost:${port}/`, { width: 400, height: 300, theme: "dark", kind: "page", selectors: ["#save", "#missing"] });
      expect(PNG.sync.read(shot.png)).toMatchObject({ width: 400, height: 300 });
      expect(shot.probes["#save"]).toMatchObject({ text: "Save" });
      expect(shot.probes["#save"]!.luminance).toBeLessThan(0.1);
      expect(shot.probes["#missing"]).toBeNull();
      expect(hits.some((h) => h.startsWith("reserved:"))).toBe(false);
      await expect(browser.shoot(`http://localhost:${port}/away`, { width: 400, height: 300, theme: "light", kind: "page", selectors: [] })).rejects.toThrow();
    } finally {
      await browser.close();
      server.close();
      reservedServer.close();
    }
  }, 60_000);

  it("launches a new Chromium after the old one dies", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<p>ok</p>");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://localhost:${(server.address() as AddressInfo).port}/`;
    const opts: ShotOptions = { width: 200, height: 100, theme: "light", kind: "page", selectors: [] };
    const browser = new CompareBrowser(() => chrome, () => ({ reservedOrigins: [], mockupPrefix: "http://127.0.0.1:1/cap/k/" }));
    try {
      await browser.shoot(url, opts);
      // As an OOM kill would: the browser goes away under vc.
      const pw = (browser as unknown as { browser: import("playwright-core").Browser }).browser;
      const gone = new Promise<void>((r) => pw.once("disconnected", () => r()));
      const cdp = await pw.newBrowserCDPSession();
      void cdp.send("Browser.crash" as never).catch(() => undefined);
      await gone;
      expect(PNG.sync.read((await browser.shoot(url, opts)).png)).toMatchObject({ width: 200, height: 100 });
    } finally {
      await browser.close();
      server.close();
    }
  }, 60_000);
});
