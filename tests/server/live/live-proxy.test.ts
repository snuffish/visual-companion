import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import type { Duplex } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import {
  LIVE_RUNTIME_PATH,
  LiveProxy,
  checkLiveUrl,
  injectRuntime,
  liveRequestAllowed,
  rewriteCsp,
  rewriteLocation,
  rewriteSetCookie,
} from "../../../src/server/live/live-proxy.js";

const APP = ["http://127.0.0.1:4000", "http://localhost:4000"];

describe("live-proxy: the rules", () => {
  it("opens only http(s) on loopback, with no userinfo and never vc's own ports", () => {
    expect(checkLiveUrl("http://localhost:5173/a?b=1", [4000]).href).toBe("http://localhost:5173/a?b=1");
    expect(checkLiveUrl("https://127.0.0.1:8443/", []).port).toBe("8443");
    expect(checkLiveUrl("http://[::1]:3000/", []).hostname).toBe("[::1]");
    expect(() => checkLiveUrl("http://example.com/", [])).toThrow(/on this machine/);
    expect(() => checkLiveUrl("http://localhost.evil.com:80/", [])).toThrow(/on this machine/);
    expect(() => checkLiveUrl("http://0.0.0.0:3000/", [])).toThrow(/on this machine/);
    expect(() => checkLiveUrl("http://user:pw@localhost:3000/", [])).toThrow(/user name/);
    expect(() => checkLiveUrl("file:///etc/passwd", [])).toThrow(/http or https/);
    expect(() => checkLiveUrl("javascript:alert(1)", [])).toThrow(/http or https/);
    expect(() => checkLiveUrl("http://localhost:4000/", [4000, 4001])).toThrow(/vc's own ports/);
    expect(() => checkLiveUrl("http://127.0.0.1:4001/", [4000, 4001])).toThrow(/vc's own ports/);
    expect(() => checkLiveUrl("http://localhost/", [80])).toThrow(/vc's own ports/);
    expect(() => checkLiveUrl("not a url", [])).toThrow(/not a URL/);
  });

  it("lets in only its own Host, its own Origin and same-site fetches", () => {
    const h = (x: IncomingHttpHeaders) => liveRequestAllowed(x, 7000);
    expect(h({ host: "127.0.0.1:7000" })).toBe(true);
    expect(h({ host: "localhost:7000", origin: "http://localhost:7000", "sec-fetch-site": "same-origin" })).toBe(true);
    // The pane frames it from vc's app port: same host, another port, so same-site.
    expect(h({ host: "127.0.0.1:7000", "sec-fetch-site": "same-site" })).toBe(true);
    expect(h({ host: "evil.example:7000" })).toBe(false);
    expect(h({ host: "127.0.0.1:7001" })).toBe(false);
    expect(h({ host: "127.0.0.1:7000", origin: "https://evil.example" })).toBe(false);
    expect(h({ host: "127.0.0.1:7000", origin: "null" })).toBe(false);
    expect(h({ host: "127.0.0.1:7000", origin: "http://127.0.0.1:5173" })).toBe(false);
    expect(h({ host: "127.0.0.1:7000", "sec-fetch-site": "cross-site" })).toBe(false);
  });

  it("follows a redirect only on the app's origin, and always onto the live origin", () => {
    const t = new URL("http://localhost:5173");
    expect(rewriteLocation("/next?x=1", t, "http://127.0.0.1:7000")).toBe("http://127.0.0.1:7000/next?x=1");
    expect(rewriteLocation("http://127.0.0.1:5173/b#c", t, "http://127.0.0.1:7000")).toBe("http://127.0.0.1:7000/b#c");
    expect(rewriteLocation("https://evil.example/", t, "http://127.0.0.1:7000")).toBeNull();
    expect(rewriteLocation("//evil.example/x", t, "http://127.0.0.1:7000")).toBeNull();
    expect(rewriteLocation("http://localhost:5174/", t, "http://127.0.0.1:7000")).toBeNull();
    expect(rewriteLocation("https://localhost:5173/", t, "http://127.0.0.1:7000")).toBeNull();
  });

  it("replaces the app's frame-ancestors with vc's and lets the runtime through a strict script-src", () => {
    expect(rewriteCsp("default-src 'self'; frame-ancestors 'none'", APP, "N")).toBe(`default-src 'self'; frame-ancestors ${APP.join(" ")}`);
    expect(rewriteCsp("script-src 'nonce-abc' 'strict-dynamic'", APP, "N")).toContain("script-src 'nonce-abc' 'strict-dynamic' 'nonce-N'");
    expect(rewriteCsp("script-src https://cdn.example", APP, "N")).toContain("script-src https://cdn.example 'self'");
    expect(rewriteCsp("script-src 'none'", APP, "N")).toContain("script-src 'self' 'nonce-N'");
    // 'unsafe-inline' stays working: no nonce is added where there was none.
    expect(rewriteCsp("script-src 'self' 'unsafe-inline'", APP, "N")).toContain("script-src 'self' 'unsafe-inline';");
    expect(rewriteSetCookie("a=1; Domain=localhost; Path=/; HttpOnly")).toBe("a=1; Path=/; HttpOnly");
  });

  it("keeps a routed server's redirects and cookie paths under its route, and lets connect-src reach the live origin", () => {
    const t = new URL("http://localhost:5681");
    const api = new URL("http://localhost:5033");
    expect(rewriteLocation("/auth/done", t, "http://127.0.0.1:7000", api)).toBe("http://127.0.0.1:7000/__vc/to/http/localhost/5033/auth/done");
    expect(rewriteLocation("http://localhost:5681/home", t, "http://127.0.0.1:7000", api)).toBe("http://127.0.0.1:7000/home");
    expect(rewriteLocation("http://localhost:5099/", t, "http://127.0.0.1:7000", api)).toBeNull();
    expect(rewriteLocation("https://idp.example/", t, "http://127.0.0.1:7000", api)).toBeNull();
    const prefix = "/__vc/to/http/localhost/5033";
    expect(rewriteSetCookie("a=1; Path=/; HttpOnly; SameSite=Strict", prefix)).toBe("a=1; Path=/; HttpOnly; SameSite=Strict");
    expect(rewriteSetCookie("b=2; path=/auth; Domain=localhost", prefix)).toBe(`b=2; path=${prefix}/auth`);
    expect(rewriteCsp("default-src 'self'; connect-src http://localhost:5033", APP, "N")).toContain("connect-src http://localhost:5033 'self'");
    expect(rewriteCsp("connect-src 'none'", APP, "N")).toContain("connect-src 'self'");
    expect(rewriteCsp("connect-src *", APP, "N")).toContain("connect-src *;");
  });

  it("adds the runtime as the last head script", () => {
    expect(injectRuntime("<head></head>", "N", "http://localhost:5681")).toBe(`<head><script src="${LIVE_RUNTIME_PATH}" nonce="N" data-vc-live data-app-origin="http://localhost:5681"></script></head>`);
    expect(injectRuntime("<html><head><title>x</title></head><body></body></html>", "N")).toBe(
      `<html><head><title>x</title><script src="${LIVE_RUNTIME_PATH}" nonce="N" data-vc-live></script></head><body></body></html>`,
    );
    expect(injectRuntime("<body><p>x</p></body>", "N")).toMatch(/^<script src="\/__vc\/live.js"[^>]*><\/script><body>/);
  });
});

/** A dev server stand-in: pages, a redirect off the origin, gzip, and a reload WebSocket. */
function fixtureApp(): Promise<{ server: Server; wss: WebSocketServer; port: number; seen: IncomingHttpHeaders[]; closed: string[] }> {
  const seen: IncomingHttpHeaders[] = [];
  /** Requests to /stream and /hang whose connection to this server closed. */
  const closed: string[] = [];
  const server = createServer((req, res) => {
    seen.push(req.headers);
    if (req.url === "/stream" || req.url === "/hang") {
      // An event stream that never ends, or a server that never answers.
      res.on("close", () => closed.push(req.url!));
      if (req.url === "/stream") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("data: 1\n\n");
      }
      return;
    }
    if (req.url === "/away") {
      res.writeHead(302, { Location: "https://evil.example/" });
      return res.end();
    }
    if (req.url === "/here") {
      res.writeHead(302, { Location: "/" });
      return res.end();
    }
    if (req.url === "/zipped") {
      res.writeHead(200, { "Content-Type": "text/html", "Content-Encoding": "gzip" });
      return res.end(gzipSync("<html><head></head><body>zipped</body></html>"));
    }
    if (req.url === "/app.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      return res.end("console.log('app')");
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
      "Set-Cookie": "sid=1; Domain=localhost; Path=/",
    });
    res.end("<!doctype html><html><head><title>Fixture</title></head><body><h1>Hello</h1></body></html>");
  });
  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws, req) => ws.send(JSON.stringify({ hello: true, origin: req.headers.origin ?? null, host: req.headers.host })));
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, wss, port: (server.address() as AddressInfo).port, seen, closed })));
}

describe("live-proxy: forwarding", () => {
  let app: Awaited<ReturnType<typeof fixtureApp>>;
  let proxy: LiveProxy;
  let reserved: number[];
  let base: string;

  beforeEach(async () => {
    app = await fixtureApp();
    reserved = [];
    proxy = new LiveProxy({ runtimeJs: () => "window.vcLiveRuntime=1", appOrigins: () => APP, reservedPorts: () => reserved });
    await proxy.listen();
    base = proxy.origin;
  });

  afterEach(async () => {
    await proxy.close();
    app.wss.close();
    await new Promise<void>((r) => app.server.close(() => r()));
  });

  const raw = (path: string, headers: Record<string, string>) =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: proxy.livePort, path, headers }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      req.on("error", reject);
      req.end();
    });

  it("forwards nothing until an app is opened", async () => {
    const r = await fetch(base + "/");
    expect(r.status).toBe(503);
    expect(app.seen).toHaveLength(0);
  });

  it("serves the page with the runtime, no X-Frame-Options and vc's frame-ancestors", async () => {
    proxy.setTarget(new URL(`http://localhost:${app.port}/`));
    const r = await fetch(base + "/");
    expect(r.status).toBe(200);
    expect(r.headers.get("x-frame-options")).toBeNull();
    expect(r.headers.get("content-security-policy")).toBe(`default-src 'self'; frame-ancestors ${APP.join(" ")}`);
    expect(r.headers.get("set-cookie")).toBe("sid=1; Path=/");
    const html = await r.text();
    expect(html).toContain(`<script src="${LIVE_RUNTIME_PATH}"`);
    expect(html.indexOf(LIVE_RUNTIME_PATH)).toBeLessThan(html.indexOf("</head>"));
    // The app saw itself loaded at its own host, not the live port.
    expect(app.seen[0]!.host).toBe(`localhost:${app.port}`);
    expect((await fetch(base + LIVE_RUNTIME_PATH)).headers.get("content-type")).toContain("javascript");
    expect(await (await fetch(base + LIVE_RUNTIME_PATH)).text()).toBe("window.vcLiveRuntime=1");
    // Scripts and other files pass through untouched.
    expect(await (await fetch(base + "/app.js")).text()).toBe("console.log('app')");
    expect(await (await fetch(base + "/zipped")).text()).toContain(`zipped`);
    expect(await (await fetch(base + "/zipped")).text()).toContain(LIVE_RUNTIME_PATH);
  });

  it("refuses a redirect off the app's origin and follows one on it", async () => {
    proxy.setTarget(new URL(`http://127.0.0.1:${app.port}/`));
    const away = await fetch(base + "/away", { redirect: "manual" });
    expect(away.status).toBe(502);
    expect(away.headers.get("location")).toBeNull();
    expect(await away.text()).toContain("Redirect refused");
    const here = await fetch(base + "/here", { redirect: "manual" });
    expect(here.status).toBe(302);
    expect(here.headers.get("location")).toBe(`${base}/`);
  });

  it("refuses requests from other sites and other Hosts", async () => {
    proxy.setTarget(new URL(`http://127.0.0.1:${app.port}/`));
    expect((await raw("/", { host: `evil.example:${proxy.livePort}` })).status).toBe(403);
    expect((await raw("/", { host: `127.0.0.1:${proxy.livePort}`, origin: "https://evil.example" })).status).toBe(403);
    expect((await raw("/", { host: `127.0.0.1:${proxy.livePort}`, "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(app.seen).toHaveLength(0);
    // The live origin's own fetches go through, with the app's own Origin.
    const ok = await raw("/", { host: `127.0.0.1:${proxy.livePort}`, origin: base });
    expect(ok.status).toBe(200);
    expect(app.seen[0]!.origin).toBe(`http://127.0.0.1:${app.port}`);
  });

  it("never forwards to vc's own ports, even when the target names one", async () => {
    reserved = [app.port];
    proxy.setTarget(new URL(`http://127.0.0.1:${app.port}/`));
    expect((await fetch(base + "/")).status).toBe(503);
    proxy.setTarget(new URL(`http://127.0.0.1:${proxy.livePort}/`));
    expect((await fetch(base + "/")).status).toBe(503);
    expect(app.seen).toHaveLength(0);
  });

  it("forwards the dev server's WebSocket from the live origin only", async () => {
    proxy.setTarget(new URL(`http://localhost:${app.port}/`));
    const open = (origin: string | null) =>
      new Promise<unknown>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${proxy.livePort}/`, origin ? { headers: { origin } } : {});
        ws.once("message", (d) => {
          resolve(JSON.parse(d.toString()));
          ws.close();
        });
        ws.once("unexpected-response", (_q, res) => resolve(res.statusCode));
        ws.once("error", () => resolve("error"));
      });
    expect(await open(base)).toEqual({ hello: true, origin: `http://localhost:${app.port}`, host: `localhost:${app.port}` });
    expect(await open("https://evil.example")).toBe(403);
    reserved = [app.port];
    expect(await open(base)).toBe(404);
  });

  it("closes the upstream request when the browser goes away, before or after the answer", async () => {
    proxy.setTarget(new URL(`http://127.0.0.1:${app.port}/`));
    // An event stream: the browser leaves once the first event came.
    await new Promise<void>((resolve) => {
      const req = request({ host: "127.0.0.1", port: proxy.livePort, path: "/stream" }, (res) =>
        res.once("data", () => {
          req.destroy();
          resolve();
        }),
      );
      req.on("error", () => {});
      req.end();
    });
    await vi.waitFor(() => expect(app.closed).toEqual(["/stream"]));
    // A server that has not answered yet.
    const req = request({ host: "127.0.0.1", port: proxy.livePort, path: "/hang" });
    req.on("error", () => {});
    req.end();
    await vi.waitFor(() => expect(app.seen).toHaveLength(2));
    req.destroy();
    await vi.waitFor(() => expect(app.closed).toEqual(["/stream", "/hang"]));
  });

  it("answers 502 when forwarding fails before the request goes out", async () => {
    const broken = new LiveProxy({
      runtimeJs: () => "",
      appOrigins: () => APP,
      reservedPorts: () => {
        throw new Error("boom");
      },
    });
    await broken.listen();
    try {
      broken.setTarget(new URL(`http://127.0.0.1:${app.port}/`));
      const r = await fetch(broken.origin + "/");
      expect(r.status).toBe(502);
      expect(app.seen).toHaveLength(0);
    } finally {
      await broken.close();
    }
  });

  describe("a second local server the app calls", () => {
    let api: Awaited<ReturnType<typeof fixtureApp>>;
    let asked: string[];
    let allow: boolean;

    beforeEach(async () => {
      api = await fixtureApp();
      asked = [];
      allow = true;
      proxy.setRouteGate(async (o) => (asked.push(o.origin), allow));
      proxy.setTarget(new URL(`http://localhost:${app.port}/`));
    });

    afterEach(async () => {
      api.wss.close();
      await new Promise<void>((r) => api.server.close(() => r()));
    });

    const routed = (path: string) => `${base}/__vc/to/http/localhost/${api.port}${path}`;

    it("forwards once the gate allows it, as if the app's page had called it", async () => {
      const r = await raw(`/__vc/to/http/localhost/${api.port}/?q=1`, { host: `127.0.0.1:${proxy.livePort}`, origin: base, referer: `${base}/login` });
      expect(r.status).toBe(200);
      expect(asked).toEqual([`http://localhost:${api.port}`]);
      expect(app.seen).toHaveLength(0);
      expect(api.seen[0]).toMatchObject({ host: `localhost:${api.port}`, origin: `http://localhost:${app.port}`, referer: `http://localhost:${app.port}/login` });
      // Path=/ stays, so the app's page and the server share the cookie as on localhost.
      expect(r.headers["set-cookie"]).toEqual(["sid=1; Path=/"]);
      // Its pages are passed through: the runtime goes only into the app's own.
      expect(r.body).not.toContain(LIVE_RUNTIME_PATH);
      const redirect = await fetch(routed("/here"), { redirect: "manual" });
      expect(redirect.headers.get("location")).toBe(routed("/"));
    });

    it("forwards nothing the gate refuses, nothing to vc's own ports and nothing with no app open", async () => {
      allow = false;
      expect((await fetch(routed("/"))).status).toBe(403);
      expect(api.seen).toHaveLength(0);
      allow = true;
      reserved = [api.port];
      expect((await fetch(routed("/"))).status).toBe(403);
      expect((await fetch(`${base}/__vc/to/http/localhost/${proxy.livePort}/`)).status).toBe(403);
      reserved = [];
      expect((await fetch(`${base}/__vc/to/http/example.com/80/`)).status).toBe(404);
      proxy.setTarget(null);
      expect((await fetch(routed("/"))).status).toBe(503);
      expect(api.seen).toHaveLength(0);
    });

    it("forwards the server's WebSocket once allowed", async () => {
      const open = () =>
        new Promise<unknown>((resolve) => {
          const ws = new WebSocket(`ws://127.0.0.1:${proxy.livePort}/__vc/to/http/localhost/${api.port}/hub`, { headers: { origin: base } });
          ws.once("message", (d) => {
            resolve(JSON.parse(d.toString()));
            ws.close();
          });
          ws.once("unexpected-response", (_q, res) => resolve(res.statusCode));
          ws.once("error", () => resolve("error"));
        });
      expect(await open()).toEqual({ hello: true, origin: `http://localhost:${app.port}`, host: `localhost:${api.port}` });
      allow = false;
      proxy.setRouteGate(async () => allow);
      expect(await open()).toBe(403);
    });

    it("a WebSocket reset while its route card waits does not crash vc, and nothing is forwarded", async () => {
      let answer!: (ok: boolean) => void;
      proxy.setRouteGate((o) => (asked.push(o.origin), new Promise<boolean>((r) => (answer = r))));
      // Registered after the proxy's own listener, so it runs once onUpgrade is waiting on the gate.
      const serverSide = new Promise<Duplex>((resolve) => proxy.server.once("upgrade", (_req, socket: Duplex) => resolve(socket)));
      const client = connect(proxy.livePort, "127.0.0.1", () =>
        client.write(
          `GET /__vc/to/http/localhost/${api.port}/hub HTTP/1.1\r\nHost: 127.0.0.1:${proxy.livePort}\r\nOrigin: ${base}\r\n` +
            "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
        ),
      );
      client.on("error", () => {});
      const socket = await serverSide;
      await vi.waitFor(() => expect(asked).toHaveLength(1));
      // Node's server drops its own error listener on upgrade: with none of vc's, this throws.
      expect(() => socket.emit("error", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }))).not.toThrow();
      expect(socket.destroyed).toBe(true);
      answer(true);
      await new Promise((r) => setTimeout(r, 50));
      expect(api.seen).toHaveLength(0);
      client.destroy();
    });
  });

  it("answers a raw request with a foreign Host with 403 on the socket too", async () => {
    proxy.setTarget(new URL(`http://127.0.0.1:${app.port}/`));
    const line = await new Promise<string>((resolve) => {
      const s = connect(proxy.livePort, "127.0.0.1", () => s.end(`GET / HTTP/1.1\r\nHost: rebind.example:${proxy.livePort}\r\nConnection: close\r\n\r\n`));
      let out = "";
      s.on("data", (d) => (out += d.toString()));
      s.on("end", () => resolve(out.split("\r\n")[0]!));
    });
    expect(line).toContain("403");
  });
});
