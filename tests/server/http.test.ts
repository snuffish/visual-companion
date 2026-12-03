import { linkSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AppServer, cookieName, screenDocument } from "../../server/http.js";
import { Hub } from "../../server/hub.js";
import { CAPS, type ServerMsg } from "../../server/protocol.js";
import { SessionFiles } from "../../server/session-files.js";
import { tempDir } from "./helpers.js";

const KEY = "k".repeat(32);
const CAP = "c".repeat(32);

let server: AppServer;
let hub: Hub;
let files: SessionFiles;
let port: number;
let base: string;

beforeEach(async () => {
  const root = tempDir();
  const web = join(root, "web-dist");
  mkdirSync(join(web, "assets"), { recursive: true });
  mkdirSync(join(web, "runtime"), { recursive: true });
  writeFileSync(join(web, "index.html"), "<!DOCTYPE html><div id=root></div>");
  writeFileSync(join(web, "assets", "app.js"), "console.log(1)");
  writeFileSync(join(web, "runtime", "runtime.js"), "window.vcRuntime=1");
  writeFileSync(join(web, "runtime", "frame.css"), "body{}");
  files = new SessionFiles(root, "app-session");
  hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => server.screenUrl(id), graceMs: 50 });
  server = new AppServer({ hub, key: KEY, screenCap: CAP, webDist: web, contentDir: files.content });
  port = await server.listen(0);
  base = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await server.close();
});

const get = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers, redirect: "manual" });
const cookie = () => ({ cookie: `${cookieName(port)}=${KEY}` });

function wsOpen(opts: { path?: string; origin?: string | null; host?: string } = {}): Promise<{ ws: WebSocket; first: Promise<ServerMsg> } | number> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {};
    if (opts.origin !== null) headers.origin = opts.origin ?? base;
    if (opts.host) headers.host = opts.host;
    const ws = new WebSocket(`ws://127.0.0.1:${port}${opts.path ?? "/ws?key=" + KEY}`, { headers });
    const first = new Promise<ServerMsg>((r) => ws.once("message", (d) => r(JSON.parse(d.toString()))));
    ws.once("open", () => resolve({ ws, first }));
    ws.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
    ws.once("error", () => resolve(-1));
  });
}

describe("server/http.ts key", () => {
  it("no key and wrong key get 403; right key bootstraps and sets the port cookie", async () => {
    expect((await get("/")).status).toBe(403);
    expect((await get("/?key=wrong")).status).toBe(403);
    expect((await get("/?key=")).status).toBe(403);
    const boot = await get(`/?key=${KEY}`);
    expect(boot.status).toBe(200);
    expect(boot.headers.get("set-cookie")).toContain(`${cookieName(port)}=${KEY}; HttpOnly; SameSite=Strict`);
    expect(await boot.text()).not.toContain(KEY);
    expect((await get("/", cookie())).status).toBe(200);
    expect((await get("/", { cookie: `vc-key-1=${KEY}` })).status).toBe(403);
  });

  it("WS upgrade: right key 101 + hello, no key or wrong key 403", async () => {
    const ok = await wsOpen();
    expect(typeof ok).toBe("object");
    const { ws, first } = ok as { ws: WebSocket; first: Promise<ServerMsg> };
    expect((await first).type).toBe("hello");
    ws.close();
    expect(await wsOpen({ path: "/ws" })).toBe(403);
    expect(await wsOpen({ path: "/ws?key=wrong" })).toBe(403);
    expect(await wsOpen({ path: "/other?key=" + KEY })).toBe(403);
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
  it("listens on 127.0.0.1 only", () => {
    expect((server.http.address() as { address: string }).address).toBe("127.0.0.1");
  });
});

describe("server/http.ts headers", () => {
  it("app page is never framed", async () => {
    const r = await get("/", cookie());
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
  it("screen route: CSP with nonce, no network, framed by self only", async () => {
    const shown = hub.screens.show("layout.html", "<h2>Pick</h2><script>alert(1)</script>");
    const id = hub.screens.current()!.id;
    const r = await get(server.screenUrl(id));
    expect(r.status).toBe(200);
    const csp = r.headers.get("content-security-policy")!;
    expect(csp).toMatch(/script-src 'nonce-[^']+'/);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    // The sandboxed frame's origin is opaque, so 'self' would block every files/ image (Phase 5 compare, 2026-12-03).
    expect(csp).toContain(`img-src http://127.0.0.1:${new URL(server.url).port} data:`);
    expect(csp).not.toContain("img-src 'self'");
    expect(r.headers.get("x-frame-options")).toBeNull();
    const nonce = /nonce-([^']+)/.exec(csp)![1]!;
    const body = await r.text();
    expect(body).toContain(`<script nonce="${nonce}">window.vcRuntime=1</script>`);
    expect(body).not.toContain(KEY);
    hub.screens.cancel();
    await shown;
  });
  it("screen route needs the screen cap, not the session key", async () => {
    void hub.screens.show("a.html", "<p>x</p>");
    const id = hub.screens.current()!.id;
    expect((await get(`/cap/${KEY}/${id}`)).status).toBe(403);
    expect((await get(`/cap/${CAP}/unknown-id`)).status).toBe(404);
    hub.screens.cancel();
  });
});

describe("server/http.ts files", () => {
  it("serves a regular file; ../, dotfile, symlink and hardlink get 404", async () => {
    writeFileSync(join(files.content, "shot.png"), "png");
    writeFileSync(join(files.content, ".secret"), "s");
    writeFileSync(join(files.dir, "outside.txt"), "o");
    symlinkSync(join(files.dir, "outside.txt"), join(files.content, "link.txt"));
    writeFileSync(join(files.content, "hard-src.txt"), "h");
    linkSync(join(files.content, "hard-src.txt"), join(files.content, "hard.txt"));
    const f = (n: string) => get(`/cap/${CAP}/files/${n}`).then((r) => r.status);
    expect(await f("shot.png")).toBe(200);
    // Readable by the opaque-origin screen frame (Phase 5 compare: same-origin CORP blocked every image).
    expect((await get(`/cap/${CAP}/files/shot.png`)).headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect((await get(`/cap/wrong-cap/files/shot.png`)).status).toBe(403);
    expect(await f("..%2Foutside.txt")).toBe(404);
    expect(await f(".secret")).toBe(404);
    expect(await f("link.txt")).toBe(404);
    expect(await f("hard.txt")).toBe(404);
    expect([403, 404]).toContain(await f(""));
  });
  it("assets: traversal gets 404", async () => {
    expect((await get("/assets/app.js", cookie())).status).toBe(200);
    expect((await get("/assets/..%2Findex.html", cookie())).status).toBe(404);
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
});
