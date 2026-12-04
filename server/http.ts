import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import {
  appHeaders,
  bootstrapHeaders,
  isAllowedOrigin,
  pathnameOf,
  plainHeaders,
  queryKey,
  safeEqual,
  screenHeaders,
} from "./auth.js";
import { MIME_TYPES, safeFile } from "./files.js";
import type { Client, Hub } from "./hub.js";
import { CAPS } from "./protocol.js";

export const HOST = "127.0.0.1";

export type AppServerOptions = {
  hub: Hub;
  key: string;
  /** Separate secret for the screen frames: it reads screens and files, nothing else. */
  screenCap: string;
  webDist: string;
  contentDir: string;
  /** `vc --dev`: read the screen runtime fresh for every screen instead of once. */
  dev?: boolean;
};

const FORBIDDEN_PAGE =
  '<!DOCTYPE html><meta charset="utf-8"><title>Visual Companion</title>' +
  '<body style="font:15px system-ui;padding:2rem"><h1 style="font-size:18px">No access</h1>' +
  "<p>Open the link that <code>vc</code> printed; it carries the session key.</p></body>";

const escapeAttr = (s: string) => s.replace(/[&"<>]/g, (c) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[c]!);

function nonce(): string {
  return randomBytes(16).toString("base64");
}

export function cookieName(port: number): string {
  return `vc-key-${port}`;
}

/** Wraps a screen fragment (or full document) in the frame CSS and the nonce'd runtime. */
export function screenDocument(fragment: string, css: string, runtimeJs: string, scriptNonce: string): string {
  const style = `<style>${css}</style>`;
  const script = `<script nonce="${escapeAttr(scriptNonce)}">${runtimeJs.replace(/<\/script/gi, "<\\/script")}</script>`;
  if (/^\s*(<!doctype|<html)/i.test(fragment)) {
    let doc = /<\/head>/i.test(fragment) ? fragment.replace(/<\/head>/i, `${style}</head>`) : style + fragment;
    doc = /<\/body>/i.test(doc) ? doc.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${script}</body>`) : doc + script;
    return doc;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${style}</head><body><main id="vc-screen">${fragment}</main>${script}</body></html>`;
}

/**
 * Two loopback listeners. `http` serves the app (key cookie, WebSocket). `screens` serves only
 * the screen frames and their files, behind the screen cap: its own port makes every screen
 * cross-origin to the app, so the frame needs no `sandbox` attribute to stay isolated.
 */
export class AppServer {
  readonly http: Server;
  readonly screens: Server;
  private wss: WebSocketServer;
  private port = 0;
  private screenPort = 0;
  private runtime: { css: string; js: string } | null = null;

  constructor(private opts: AppServerOptions) {
    this.http = createServer((req, res) => this.route(req, res));
    this.screens = createServer((req, res) => this.screenRoute(req, res));
    this.wss = new WebSocketServer({ noServer: true, maxPayload: CAPS.wsPayload });
    this.http.on("upgrade", (req, socket, head) => {
      if (pathnameOf(req.url ?? "") !== "/ws" || !this.authorized(req) || !isAllowedOrigin(req.headers, this.port)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.onSocket(ws));
    });
  }

  /** Starts the app on `port` (0: any free port) and the screen listener on a free port. */
  async listen(port = 0): Promise<number> {
    const start = (server: Server, p: number) =>
      new Promise<number>((resolve, reject) => {
        server.once("error", reject);
        server.listen(p, HOST, () => resolve((server.address() as AddressInfo).port));
      });
    this.port = await start(this.http, port);
    this.screenPort = await start(this.screens, 0);
    return this.port;
  }

  get url(): string {
    return `http://${HOST}:${this.port}/?key=${encodeURIComponent(this.opts.key)}`;
  }

  /** Where screen frames load from: a different port, so a different origin from the app. */
  get screenOrigin(): string {
    return `http://${HOST}:${this.screenPort}`;
  }

  /** The app's and the screen listener's ports on loopback. */
  get ports(): number[] {
    return [this.port, this.screenPort];
  }

  /** Prefix of every screen and screen file URL; only the compare browser's mockup pages may load it. */
  get capPrefix(): string {
    return `${this.screenOrigin}/cap/${this.opts.screenCap}/`;
  }

  /** Origins the app can be opened at; the only ones allowed to frame a screen. */
  private get appOrigins(): string[] {
    return [`http://${HOST}:${this.port}`, `http://localhost:${this.port}`];
  }

  /** Absolute `<screen origin>/cap/<cap>/<id>`, so a screen's relative `files/<name>` resolves to the files route. */
  screenUrl(id: string): string {
    return `${this.screenOrigin}/cap/${this.opts.screenCap}/${id}`;
  }

  async close(): Promise<void> {
    for (const ws of this.wss.clients) ws.terminate();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    for (const server of [this.http, this.screens]) {
      server.closeAllConnections?.();
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private authorized(req: IncomingMessage): boolean {
    const fromQuery = queryKey(req.url ?? "");
    if (fromQuery !== null) return Boolean(fromQuery) && safeEqual(fromQuery, this.opts.key);
    const cookie = (req.headers.cookie ?? "")
      .split(";")
      .map((p) => p.trim())
      .find((p) => p.startsWith(cookieName(this.port) + "="));
    const value = cookie?.slice(cookieName(this.port).length + 1);
    return Boolean(value) && safeEqual(value!, this.opts.key);
  }

  /** The screen frame's CSS (web/dist/runtime/frame.css). */
  frameCss(): string {
    return this.loadRuntime().css;
  }

  private loadRuntime(): { css: string; js: string } {
    if (!this.runtime || this.opts.dev) {
      const dir = join(this.opts.webDist, "runtime");
      this.runtime = { css: readFileSync(join(dir, "frame.css"), "utf8"), js: readFileSync(join(dir, "runtime.js"), "utf8") };
    }
    return this.runtime;
  }

  /** `vc --dev`: tells every open page that web/dist changed, so it reloads with the new build. */
  reloadClients(): void {
    const msg = JSON.stringify({ type: "dev-reload" });
    for (const ws of this.wss.clients) ws.send(msg);
  }

  private onSocket(ws: WebSocket): void {
    const client: Client = { send: (msg) => ws.send(JSON.stringify(msg)) };
    this.opts.hub.connect(client);
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString());
      } catch {
        return;
      }
      try {
        this.opts.hub.handle(client, parsed);
      } catch (e) {
        client.send({ type: "error", message: (e as Error).message });
      }
    });
    // Without a listener the error would crash the server. ws already closes the socket itself
    // (e.g. a 1009 close frame over maxPayload, with a timer that destroys it if the peer never
    // answers); terminate() here would destroy it before that frame is written, and the client
    // would see 1006 instead of the reason.
    ws.on("error", () => {});
    ws.on("close", () => this.opts.hub.disconnect(client));
  }

  private send(res: ServerResponse, status: number, headers: Record<string, string>, body: string | Buffer): void {
    res.writeHead(status, headers);
    res.end(body);
  }

  private appHeaders(contentType: string, extra: Record<string, string> = {}): Record<string, string> {
    return appHeaders(contentType, this.screenOrigin, extra);
  }

  /** The screen listener: `/cap/<cap>/<id>` and `/cap/<cap>/files/<name>`, nothing else. */
  private screenRoute(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== "GET" && req.method !== "HEAD") return this.send(res, 405, plainHeaders(), "Method not allowed");
    const cap = /^\/cap\/([^/]+)\/(?:files\/([^/]+)|([^/]+))$/.exec(pathnameOf(req.url ?? "/"));
    if (!cap) return this.send(res, 404, plainHeaders(), "Not found");
    return this.capRoute(res, cap[1]!, cap[2] !== undefined ? "files" : "screen", cap[2] ?? cap[3]!);
  }

  private route(req: IncomingMessage, res: ServerResponse): void {
    const url = req.url ?? "/";
    const path = pathnameOf(url);
    if (req.method !== "GET" && req.method !== "HEAD") return this.send(res, 405, plainHeaders(), "Method not allowed");

    if (!this.authorized(req)) return this.send(res, 403, this.appHeaders("text/html; charset=utf-8"), FORBIDDEN_PAGE);

    const key = queryKey(url);
    if (path === "/" && key) {
      const n = nonce();
      const page = `<!DOCTYPE html><meta charset="utf-8"><title>Visual Companion</title><script nonce="${n}">location.replace("/")</script>`;
      return this.send(res, 200, {
        ...bootstrapHeaders(n),
        "Set-Cookie": `${cookieName(this.port)}=${this.opts.key}; HttpOnly; SameSite=Strict; Path=/`,
      }, page);
    }
    if (path === "/") {
      const index = join(this.opts.webDist, "index.html");
      if (!existsSync(index)) return this.send(res, 500, plainHeaders(), "web/dist is missing: run `npm run build` in the visual-companion project.");
      return this.send(res, 200, this.appHeaders("text/html; charset=utf-8"), readFileSync(index));
    }
    const asset = /^\/assets\/([^/]+)$/.exec(path);
    if (asset) {
      const file = safeFile(join(this.opts.webDist, "assets"), asset[1]!);
      if (!file) return this.send(res, 404, plainHeaders(), "Not found");
      return this.send(res, 200, this.appHeaders(MIME_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream"), readFileSync(file));
    }
    return this.send(res, 404, plainHeaders(), "Not found");
  }

  private capRoute(res: ServerResponse, cap: string, kind: "screen" | "files", name: string): void {
    if (!safeEqual(cap, this.opts.screenCap)) return this.send(res, 403, plainHeaders(), "Forbidden");
    if (kind === "files") {
      const file = safeFile(this.opts.contentDir, name);
      if (!file) return this.send(res, 404, plainHeaders(), "Not found");
      // Same origin as the screen frame that shows them (same-origin CORP from plainHeaders holds).
      // The secret screen cap in the path is what guards these files.
      const headers = plainHeaders(MIME_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream");
      delete headers["X-Frame-Options"];
      return this.send(res, 200, headers, readFileSync(file));
    }
    const html = this.opts.hub.screens.html(name);
    if (html === null) return this.send(res, 404, plainHeaders(), "Not found");
    let runtime: { css: string; js: string };
    try {
      runtime = this.loadRuntime();
    } catch {
      return this.send(res, 500, plainHeaders(), "web/dist/runtime is missing: run `npm run build`.");
    }
    const n = nonce();
    return this.send(res, 200, screenHeaders(n, this.appOrigins), screenDocument(html, runtime.css, runtime.js, n));
  }
}
