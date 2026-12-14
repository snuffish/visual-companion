import { linkSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AppServer, screenDocument } from "../../../src/server/http/http.js";
import { Hub } from "../../../src/server/session/hub.js";
import { CAPS, type ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const CAP = "c".repeat(32);

let server: AppServer;
let hub: Hub;
let files: SessionFiles;
let port: number;
let base: string;

beforeEach(async () => {
  const root = tempDir();
  const web = join(root, "web-dist");
  const runtime = join(root, "runtime-dist");
  mkdirSync(join(web, "assets"), { recursive: true });
  mkdirSync(runtime, { recursive: true });
  writeFileSync(join(web, "index.html"), "<!DOCTYPE html><div id=root></div>");
  writeFileSync(join(web, "assets", "app.js"), "console.log(1)");
  writeFileSync(join(runtime, "runtime.js"), "window.vcRuntime=1");
  writeFileSync(join(runtime, "frame.css"), "body{}");
  files = new SessionFiles(root, "app-session");
  hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => server.screenUrl(id), graceMs: 50 });
  server = new AppServer({ hub, screenCap: CAP, webDist: web, runtimeDist: runtime });
  port = await server.listen(0);
  base = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await server.close();
});

const get = (path: string, headers: Record<string, string> = {}) => fetch(/^https?:/.test(path) ? path : base + path, { headers, redirect: "manual" });
/** A path on the screen-only listener. */
const sget = (path: string) => get(server.screenOrigin + path);

function wsOpen(opts: { path?: string; origin?: string | null; host?: string } = {}): Promise<{ ws: WebSocket; first: Promise<ServerMsg> } | number> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {};
    if (opts.origin !== null) headers.origin = opts.origin ?? base;
    if (opts.host) headers.host = opts.host;
    const ws = new WebSocket(`ws://127.0.0.1:${port}${opts.path ?? "/ws"}`, { headers });
    const first = new Promise<ServerMsg>((r) => ws.once("message", (d) => r(JSON.parse(d.toString()))));
    ws.once("open", () => resolve({ ws, first }));
    ws.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
    ws.once("error", () => resolve(-1));
  });
}

describe("server/http.ts no key", () => {
  it("serves the app at / with no key, no cookie and no redirect", async () => {
    expect(server.url).toBe(`${base}/`);
    const r = await get("/");
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(await r.text()).toContain('<div id=root>');
  });

  // fetch() won't override Host, so speak HTTP over a raw socket. Resolves the status line and headers.
  const raw = (host: string, path = "/") =>
    new Promise<string>((resolve, reject) => {
      const s = connect(port, "127.0.0.1", () => s.end(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
      let out = "";
      s.on("data", (d) => (out += d.toString()));
      s.on("end", () => resolve(out.split("\r\n\r\n")[0]!));
      s.on("error", reject);
    });

  it("refuses a foreign Host on the app routes (DNS rebinding)", async () => {
    expect(await raw(`evil.example:${port}`)).toContain("403");
    expect(await raw(`127.0.0.1:${port + 1}`)).toContain("403");
    expect(await raw(`127.0.0.1:${port}`)).toContain("200");
  });

  it("sends / on localhost to 127.0.0.1, so the screen and live frames are same-site", async () => {
    const r = await raw(`localhost:${port}`, "/?x=1");
    expect(r.split("\r\n")[0]).toContain("308");
    expect(r).toMatch(new RegExp(`\\r\\nlocation: ${base}/\\?x=1(\\r\\n|$)`, "i"));
  });

  it("WS upgrade: /ws 101 + hello with no key; other paths 403", async () => {
    const ok = await wsOpen();
    expect(typeof ok).toBe("object");
    const { ws, first } = ok as { ws: WebSocket; first: Promise<ServerMsg> };
    expect((await first).type).toBe("hello");
    ws.close();
    expect(await wsOpen({ path: "/other" })).toBe(403);
  });
});

describe("server/http.ts Origin and Host", () => {
  it("refuses a wrong Origin, a null Origin and a foreign Host", async () => {
    expect(await wsOpen({ origin: "http://evil.example" })).toBe(403);
    expect(await wsOpen({ origin: "null" })).toBe(403);
    expect(await wsOpen({ origin: `http://127.0.0.1:${port + 1}` })).toBe(403);
    expect(await wsOpen({ host: `evil.example:${port}`, origin: `http://evil.example:${port}` })).toBe(403);
  });
  it("accepts localhost with a matching Origin", async () => {
    const r = await wsOpen({ host: `localhost:${port}`, origin: `http://localhost:${port}` });
    expect(typeof r).toBe("object");
    (r as { ws: WebSocket }).ws.close();
  });
});

describe("server/http.ts bind", () => {
  it("listens on 127.0.0.1 only, screens on a second port", () => {
    expect((server.http.address() as { address: string }).address).toBe("127.0.0.1");
    const screens = server.screens.address() as { address: string; port: number };
    expect(screens.address).toBe("127.0.0.1");
    expect(screens.port).not.toBe(port);
    expect(server.screenOrigin).toBe(`http://127.0.0.1:${screens.port}`);
  });
});

describe("server/http.ts headers", () => {
  it("app page is never framed", async () => {
    const r = await get("/");
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(r.headers.get("content-security-policy")).toContain(`frame-src 'self' ${server.screenOrigin} ${server.live.origin};`);
  });
  it("the live port is one of vc's own ports, never proxied to or compared", () => {
    expect(server.ports).toHaveLength(3);
    expect(server.ports[2]).toBe(server.live.livePort);
    expect(server.live.livePort).not.toBe(port);
  });
  it("screen route: on the screen port, CSP with nonce, no network, framed by the app only", async () => {
    const shown = hub.screens.show("layout.html", "<h2>Pick</h2><script>alert(1)</script>");
    const id = hub.screens.current()!.id;
    // Cross-origin to the app: that isolates the frame now that it has no sandbox (desktop browser, 2026-12-03).
    expect(new URL(server.screenUrl(id)).origin).toBe(server.screenOrigin);
    expect(server.screenOrigin).not.toBe(base);
    const r = await get(server.screenUrl(id));
    expect(r.status).toBe(200);
    const csp = r.headers.get("content-security-policy")!;
    expect(csp).toMatch(/script-src 'nonce-[^']+'/);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain(`frame-ancestors ${base} http://localhost:${port}`);
    expect(csp).not.toContain("frame-ancestors 'self'");
    expect(csp).toContain("img-src 'self' data:");
    expect(r.headers.get("cross-origin-resource-policy")).toBe("same-site");
    expect(r.headers.get("x-frame-options")).toBeNull();
    const nonce = /nonce-([^']+)/.exec(csp)![1]!;
    const body = await r.text();
    expect(body).toContain(`<script nonce="${nonce}">window.vcRuntime=1</script>`);
    hub.screens.cancel("stopped");
    await shown;
  });
  it("screen route needs the screen cap", async () => {
    void hub.screens.show("a.html", "<p>x</p>");
    const id = hub.screens.current()!.id;
    expect((await sget(`/cap/${"k".repeat(32)}/${id}/`)).status).toBe(403);
    expect((await sget(`/cap/${CAP}/unknown-id/`)).status).toBe(404);
    // Without the slash, relative files/ would resolve outside the screen's folder.
    expect((await sget(`/cap/${CAP}/${id}`)).status).toBe(404);
    hub.screens.cancel("stopped");
  });
  it("the app port no longer serves screens; the screen port serves nothing else", async () => {
    void hub.screens.show("a.html", "<p>x</p>");
    const id = hub.screens.current()!.id;
    expect((await get(`/cap/${CAP}/${id}/`)).status).toBe(404);
    expect((await sget(`/cap/${CAP}/${id}/`)).status).toBe(200);
    expect((await sget("/")).status).toBe(404);
    expect((await sget("/assets/app.js")).status).toBe(404);
    hub.screens.cancel("stopped");
  });
});

describe("server/http.ts files", () => {
  it("serves a regular file; ../, dotfile, symlink and hardlink get 404", async () => {
    writeFileSync(join(files.content, "shot.png"), "png");
    writeFileSync(join(files.content, ".secret"), "s");
    writeFileSync(join(files.dir, "outside.txt"), "o");
    writeFileSync(join(files.dir, "outside.png"), "o");
    symlinkSync(join(files.dir, "outside.png"), join(files.content, "link.png"));
    writeFileSync(join(files.content, "hard-src.png"), "h");
    linkSync(join(files.content, "hard-src.png"), join(files.content, "hard.png"));
    void hub.screens.show("a.html", '<img src="files/shot.png">');
    const id = hub.screens.current()!.id;
    const f = (n: string) => sget(`/cap/${CAP}/${id}/files/${n}`).then((r) => r.status);
    expect(await f("shot.png")).toBe(200);
    // The screen's relative files/ resolves to this route.
    expect(new URL("files/shot.png", server.screenUrl(id)).href).toBe(`${server.screenOrigin}/cap/${CAP}/${id}/files/shot.png`);
    // Same origin as the screen frame that shows them, so same-origin CORP holds.
    expect((await sget(`/cap/${CAP}/${id}/files/shot.png`)).headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect((await sget(`/cap/wrong-cap/${id}/files/shot.png`)).status).toBe(403);
    expect((await sget(`/cap/${CAP}/unknown-id/files/shot.png`)).status).toBe(404);
    expect((await sget(`/cap/${CAP}/files/shot.png`)).status).toBe(404);
    expect(await f("..%2Foutside.png")).toBe(404);
    expect(await f(".secret")).toBe(404);
    expect(await f("link.png")).toBe(404);
    expect(await f("hard.png")).toBe(404);
    expect([403, 404]).toContain(await f(""));
    hub.screens.cancel("stopped");
  });
  it("serves images only, each under a sandboxing CSP: a saved screen or script is a 404", async () => {
    void hub.screens.show("earlier.html", "<script>alert(1)</script>");
    writeFileSync(join(files.content, "app.js"), "alert(1)");
    writeFileSync(join(files.content, "data.json"), "{}");
    writeFileSync(join(files.content, "shot.png"), "png");
    writeFileSync(join(files.content, "logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
    void hub.screens.show("b.html", '<img src="files/shot.png">');
    const id = hub.screens.current()!.id;
    const f = (n: string) => sget(`/cap/${CAP}/${id}/files/${n}`);
    // A screen that jumps to files/earlier.html would otherwise load it as a plain page, scripts on.
    expect((await f("earlier.html")).status).toBe(404);
    expect((await f("app.js")).status).toBe(404);
    expect((await f("data.json")).status).toBe(404);
    for (const [name, type] of [
      ["shot.png", "image/png"],
      ["logo.svg", "image/svg+xml"],
    ] as const) {
      const r = await f(name);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe(type);
      expect(r.headers.get("content-security-policy")).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    hub.screens.cancel("stopped");
  });
  it("a screen file deleted while open answers 404 and vc keeps serving", async () => {
    void hub.screens.show("gone.html", "<p>x</p>");
    const id = hub.screens.current()!.id;
    expect((await sget(`/cap/${CAP}/${id}/`)).status).toBe(200);
    rmSync(join(files.content, "gone.html"));
    expect((await sget(`/cap/${CAP}/${id}/`)).status).toBe(404);
    // The listener is still up: the next request is answered, not refused.
    expect((await sget(`/cap/${CAP}/${id}/`)).status).toBe(404);
    expect((await get("/")).status).toBe(200);
    hub.screens.cancel("stopped");
  });
  it("a read that throws in the screen route answers 500 instead of reaching the process", async () => {
    void hub.screens.show("boom.html", "<p>x</p>");
    const id = hub.screens.current()!.id;
    const html = hub.screens.html.bind(hub.screens);
    hub.screens.html = () => {
      throw new Error("EIO");
    };
    try {
      expect((await sget(`/cap/${CAP}/${id}/`)).status).toBe(500);
    } finally {
      hub.screens.html = html;
    }
    expect((await sget(`/cap/${CAP}/${id}/`)).status).toBe(200);
    hub.screens.cancel("stopped");
  });
  it("a screen brought back from an earlier run reads files from that run's folder", async () => {
    const old = new SessionFiles(tempDir(), "earlier-run");
    const path = old.writeScreen("lantern-v5.html", '<img src="files/1.png">');
    writeFileSync(join(old.content, "1.png"), "old");
    // This run pasted its own 1.png: the restored screen must still get the earlier run's.
    writeFileSync(join(files.content, "1.png"), "new");
    hub.restoreScreens({ screens: [{ file: "lantern-v5.html", path }], pending: false });
    const id = hub.screens.history()[0]!.id;
    const r = await get(new URL("files/1.png", server.screenUrl(id)).href);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("old");
  });
  it("assets: traversal gets 404", async () => {
    expect((await get("/assets/app.js")).status).toBe(200);
    expect((await get("/assets/..%2Findex.html")).status).toBe(404);
  });
});

describe("server/http.ts caps", () => {
  it("closes a socket that sends more than maxPayload", async () => {
    const { ws, first } = (await wsOpen()) as { ws: WebSocket; first: Promise<ServerMsg> };
    await first;
    const closed = new Promise<number>((r) => ws.once("close", (code) => r(code)));
    ws.send("x".repeat(CAPS.wsPayload + 1));
    expect(await closed).toBe(1009);
  });
  it("rejects an oversize message with an error", async () => {
    const { ws, first } = (await wsOpen()) as { ws: WebSocket; first: Promise<ServerMsg> };
    await first;
    const reply = new Promise<ServerMsg>((r) => ws.once("message", (d) => r(JSON.parse(d.toString()))));
    ws.send(JSON.stringify({ type: "send", text: "x".repeat(CAPS.message + 1) }));
    expect(await reply).toMatchObject({ type: "error", message: expect.stringContaining("longer than") });
    ws.close();
  });
});

describe("server/http.ts screenDocument", () => {
  it("wraps a fragment and injects into a full document", () => {
    expect(screenDocument("<p>x</p>", "c", "j", "n")).toContain('<main id="vc-screen"><p>x</p></main><script nonce="n">j</script>');
    const full = screenDocument("<!DOCTYPE html><html><head></head><body><p>y</p></body></html>", "c", "j", "n");
    expect(full).toContain("<style>c</style></head>");
    expect(full).toContain('<script nonce="n">j</script></body>');
  });
  it("puts a runtime or CSS holding $& or $' in as written", () => {
    const full = screenDocument("<html><head></head><body><p>y</p></body></html>", "a::before{content:\"$&\"}", "s.replace(/x/, \"$&$'\")", "n");
    expect(full).toContain("<style>a::before{content:\"$&\"}</style></head>");
    expect(full).toContain("<script nonce=\"n\">s.replace(/x/, \"$&$'\")</script></body>");
  });
});

describe("server/http.ts dev mode", () => {
  it("caches the screen runtime normally, reads it fresh with dev, and tells open pages to reload", async () => {
    const webDist = server["opts"].webDist;
    const runtimeDist = server["opts"].runtimeDist;
    const runtimeJs = join(runtimeDist, "runtime.js");
    hub.screens.show("a.html", "<p>a</p>");
    const screenHtml = async () => (await get(server.screenUrl(hub.screens.current()!.id))).text();
    expect(await screenHtml()).toContain("window.vcRuntime=1");
    writeFileSync(runtimeJs, "window.vcRuntime=2");
    expect(await screenHtml()).toContain("window.vcRuntime=1");

    await server.close();
    server = new AppServer({ hub, screenCap: CAP, webDist, runtimeDist, dev: true });
    port = await server.listen(0);
    base = `http://127.0.0.1:${port}`;
    expect(await screenHtml()).toContain("window.vcRuntime=2");
    writeFileSync(runtimeJs, "window.vcRuntime=3");
    expect(await screenHtml()).toContain("window.vcRuntime=3");

    const open = await wsOpen();
    if (typeof open === "number") throw new Error(`socket refused: ${open}`);
    await open.first;
    const next = new Promise<ServerMsg>((r) => open.ws.once("message", (d) => r(JSON.parse(d.toString()))));
    server.reloadClients();
    expect(await next).toEqual({ type: "dev-reload" });
    open.ws.close();
  });
});
