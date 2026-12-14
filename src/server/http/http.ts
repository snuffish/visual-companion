import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { appHeaders, isAllowedHost, isAllowedOrigin, pathnameOf, plainHeaders, safeEqual, screenHeaders } from "./auth.js";
import { FILE_CSP, IMAGE_TYPES, MIME_TYPES, safeFile } from "./files.js";
import type { Client, Hub } from "../session/hub.js";
import { LiveProxy } from "../live/live-proxy.js";
import { CAPS } from "../../shared/protocol.js";
import { RECORD_SCREEN } from "../session/records-view.js";

export const HOST = "127.0.0.1";

export type AppServerOptions = {
  hub: Hub;
  /** Separate secret for the screen frames: it reads screens and files, nothing else. */
  screenCap: string;
  webDist: string;
  runtimeDist: string;
  /** `vc --dev`: read the screen runtime fresh for every screen instead of once. */
  dev?: boolean;
  /** `vc show`: `POST /api/show` with this token as Bearer; `GET /api/vc` names `pid`. Left out, both are 404. */
  cliShow?: CliShowRoute;
};

export type CliShowRoute = {
  token: string;
  pid: number;
  /** Resolves to the JSON answer; rejects with an error carrying `status` (400, 409) for a refusal. */
  handle: (body: unknown, signal: AbortSignal) => Promise<unknown>;
};

/** Body cap of `POST /api/show`: the same as a WebSocket frame. */
export const CLI_SHOW_MAX_BYTES = CAPS.wsPayload;

const escapeAttr = (s: string) => s.replace(/[&"<>]/g, (c) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[c]!);

function nonce(): string {
  return randomBytes(16).toString("base64");
}

/** Wraps a screen fragment (or full document) in the frame CSS and the nonce'd runtime. */
export function screenDocument(fragment: string, css: string, runtimeJs: string, scriptNonce: string): string {
  const style = `<style>${css}</style>`;
  const script = `<script nonce="${escapeAttr(scriptNonce)}">${runtimeJs.replace(/<\/script/gi, "<\\/script")}</script>`;
  if (/^\s*(<!doctype|<html)/i.test(fragment)) {
    // Function replacers: a `$&` or `$'` in the CSS or the runtime stays as written.
    let doc = /<\/head>/i.test(fragment) ? fragment.replace(/<\/head>/i, () => `${style}</head>`) : style + fragment;
    doc = /<\/body>/i.test(doc) ? doc.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `${script}</body>`) : doc + script;
    return doc;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${style}</head><body><main id="vc-screen">${fragment}</main>${script}</body></html>`;
}

/**
 * Two loopback listeners. `http` serves the app and its WebSocket with no key: Host must name
 * this loopback port, and Origin guards the socket. `screens` serves only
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
  private liveJs: string | null = null;
  /** The live port: the app open in the Live pane, proxied so the pane can frame it. */
  readonly live: LiveProxy;

  constructor(private opts: AppServerOptions) {
    this.live = new LiveProxy({
      runtimeJs: () => {
        if (this.liveJs === null || this.opts.dev) this.liveJs = readFileSync(join(this.opts.runtimeDist, "live.js"), "utf8");
        return this.liveJs;
      },
      appOrigins: () => this.appOrigins,
      reservedPorts: () => [this.port, this.screenPort],
    });
    this.http = createServer((req, res) => this.route(req, res));
    this.screens = createServer((req, res) => this.screenRoute(req, res));
    this.wss = new WebSocketServer({ noServer: true, maxPayload: CAPS.wsPayload });
    this.http.on("upgrade", (req, socket, head) => {
      if (pathnameOf(req.url ?? "") !== "/ws" || !isAllowedOrigin(req.headers, this.port)) {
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
    await this.live.listen();
    return this.port;
  }

  get url(): string {
    return `http://${HOST}:${this.port}/`;
  }

  /** Where screen frames load from: a different port, so a different origin from the app. */
  get screenOrigin(): string {
    return `http://${HOST}:${this.screenPort}`;
  }

  /** vc's own ports on loopback: the app, the screen listener and the live port. Never compared or proxied to. */
  get ports(): number[] {
    return [this.port, this.screenPort, this.live.livePort];
  }

  /** Prefix of every screen and screen file URL; only the compare browser's mockup pages may load it. */
  get capPrefix(): string {
    return `${this.screenOrigin}/cap/${this.opts.screenCap}/`;
  }

  /** Origins the app can be opened at; the only ones allowed to frame a screen or the live port. */
  get appOrigins(): string[] {
    return [`http://${HOST}:${this.port}`, `http://localhost:${this.port}`];
  }

  /**
   * Absolute `<screen origin>/cap/<cap>/<id>/`. The trailing slash makes a screen's relative
   * `files/<name>` resolve to `<id>/files/<name>`, read from that screen's own folder.
   */
  screenUrl(id: string): string {
    return `${this.screenOrigin}/cap/${this.opts.screenCap}/${id}/`;
  }

  async close(): Promise<void> {
    for (const ws of this.wss.clients) ws.terminate();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    for (const server of [this.http, this.screens]) {
      server.closeAllConnections?.();
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await this.live.close();
  }

  /** The screen frame's CSS (dist/runtime/frame.css). */
  frameCss(): string {
    return this.loadRuntime().css;
  }

  private loadRuntime(): { css: string; js: string } {
    if (!this.runtime || this.opts.dev) {
      const dir = this.opts.runtimeDist;
      this.runtime = { css: readFileSync(join(dir, "frame.css"), "utf8"), js: readFileSync(join(dir, "runtime.js"), "utf8") };
    }
    return this.runtime;
  }

  /** `vc --dev`: tells every open page that dist/web or dist/runtime changed, so it reloads with the new build. */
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
    return appHeaders(contentType, [this.screenOrigin, this.live.origin], extra);
  }

  /** The screen listener: `/cap/<cap>/<id>/` and `/cap/<cap>/<id>/files/<name>`, nothing else. */
  private screenRoute(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== "GET" && req.method !== "HEAD") return this.send(res, 405, plainHeaders(), "Method not allowed");
    const cap = /^\/cap\/([^/]+)\/([^/]+)\/(?:files\/([^/]+))?$/.exec(pathnameOf(req.url ?? "/"));
    if (!cap) return this.send(res, 404, plainHeaders(), "Not found");
    // A throw here would reach uncaughtException, which stops vc: a frame reload must never do that.
    try {
      this.capRoute(res, cap[1]!, cap[2]!, cap[3]);
    } catch {
      if (!res.headersSent) this.send(res, 500, plainHeaders(), "The screen could not be read");
      else res.destroy();
    }
  }

  private route(req: IncomingMessage, res: ServerResponse): void {
    const url = req.url ?? "/";
    const path = pathnameOf(url);
    if (path === "/api/show" && req.method === "POST") {
      if (!isAllowedHost(req.headers, this.port)) return this.send(res, 403, plainHeaders(), "Forbidden");
      return this.apiShow(req, res);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return this.send(res, 405, plainHeaders(), "Method not allowed");

    // A foreign Host is a DNS-rebinding page; only 127.0.0.1 and localhost on this port get the app.
    if (!isAllowedHost(req.headers, this.port)) return this.send(res, 403, plainHeaders(), "Forbidden");

    // `vc show` checks the pid before it sends its token: a reused port or pid gets nothing.
    if (path === "/api/vc" && this.opts.cliShow) return this.send(res, 200, plainHeaders("application/json; charset=utf-8"), JSON.stringify({ pid: this.opts.cliShow.pid }));

    if (path === "/") {
      // Screen frames and the live port load from 127.0.0.1. Under a page on localhost the browser marks those
      // loads cross-site and the live port refuses them (liveRequestAllowed), so the app moves to 127.0.0.1 too.
      if (req.headers.host === `localhost:${this.port}`) return this.send(res, 308, { ...plainHeaders(), Location: `http://${HOST}:${this.port}${url}` }, "");
      const index = join(this.opts.webDist, "index.html");
      if (!existsSync(index)) return this.send(res, 500, plainHeaders(), "dist/web is missing: run `npm run build` in the visual-companion project.");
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

  /**
   * `vc show`: a screen from a terminal, answered with the user's result. Only a caller holding the run
   * file's token gets in, and never a browser: they send Origin (or Sec-Fetch-Site) on every POST.
   * Headers are checked before the body is read; the body is capped while it streams.
   */
  private apiShow(req: IncomingMessage, res: ServerResponse): void {
    const cli = this.opts.cliShow;
    const json = plainHeaders("application/json; charset=utf-8");
    const fail = (status: number, error: string, extra: Record<string, string> = {}) => this.send(res, status, { ...json, ...extra }, JSON.stringify({ error }));
    if (!cli) return fail(404, "Not found");
    if (req.headers.origin !== undefined || req.headers["sec-fetch-site"] !== undefined) return fail(403, "Forbidden");
    const auth = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
    if (!auth || !safeEqual(auth[1]!, cli.token)) return fail(401, "Unauthorized");
    if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return fail(415, "Send application/json");
    const tooBig = () => {
      fail(413, `The screen and its images are over ${CLI_SHOW_MAX_BYTES} bytes`, { Connection: "close" });
      res.once("finish", () => req.destroy());
    };
    if (Number(req.headers["content-length"] ?? 0) > CLI_SHOW_MAX_BYTES) return tooBig();

    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on("data", (c: Buffer) => {
      if (over) return;
      size += c.length;
      if (size > CLI_SHOW_MAX_BYTES) {
        over = true;
        chunks.length = 0;
        return tooBig();
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (over) return;
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return fail(400, "The body is not JSON");
      }
      // The request's own close fires once the body is read; the response's closes when the caller goes away.
      const ac = new AbortController();
      res.on("close", () => {
        if (!res.writableEnded) ac.abort();
      });
      cli.handle(body, ac.signal).then(
        (answer) => {
          if (!res.writableEnded && !res.destroyed) this.send(res, 200, json, JSON.stringify(answer));
        },
        (e: Error & { status?: number }) => {
          if (!res.writableEnded && !res.destroyed) fail(e.status && e.status >= 400 && e.status < 500 ? e.status : 500, e.message);
        },
      );
    });
  }

  /** `file` set: that file from the screen's folder; unset: the screen itself. */
  private capRoute(res: ServerResponse, cap: string, id: string, file?: string): void {
    if (!safeEqual(cap, this.opts.screenCap)) return this.send(res, 403, plainHeaders(), "Forbidden");
    // A decision record's mockup copy (History, Decisions tab): the frame CSS around it, no runtime, read-only.
    if (RECORD_SCREEN.test(id)) {
      const rec = this.opts.hub.records.mockup(id);
      if (!rec) return this.send(res, 404, plainHeaders(), "Not found");
      if (file !== undefined) return this.sendScreenFile(res, rec.dir, file);
      let css: string;
      try {
        css = this.loadRuntime().css;
      } catch {
        return this.send(res, 500, plainHeaders(), "dist/runtime is missing: run `npm run build`.");
      }
      const n = nonce();
      return this.send(res, 200, screenHeaders(n, this.appOrigins), screenDocument(rec.html, css, "", n));
    }
    if (file !== undefined) return this.sendScreenFile(res, this.opts.hub.screens.filesDir(id), file);
    const html = this.opts.hub.screens.html(id);
    if (html === null) return this.send(res, 404, plainHeaders(), "Not found");
    let runtime: { css: string; js: string };
    try {
      runtime = this.loadRuntime();
    } catch {
      return this.send(res, 500, plainHeaders(), "dist/runtime is missing: run `npm run build`.");
    }
    const n = nonce();
    return this.send(res, 200, screenHeaders(n, this.appOrigins), screenDocument(html, runtime.css, runtime.js, n));
  }

  /**
   * `files/<name>` of a screen or a record's mockup copy: images only (IMAGE_TYPES), each under FILE_CSP.
   * Same origin as the screen frame that shows them (same-origin CORP from plainHeaders holds);
   * the secret screen cap in the path is what guards them. A file gone from disk is a 404.
   */
  private sendScreenFile(res: ServerResponse, dir: string | null, file: string): void {
    const type = IMAGE_TYPES[extname(file).toLowerCase()];
    const path = type && dir ? safeFile(dir, file) : null;
    if (!type || !path) return this.send(res, 404, plainHeaders(), "Not found");
    let body: Buffer;
    try {
      body = readFileSync(path);
    } catch {
      return this.send(res, 404, plainHeaders(), "Not found");
    }
    const headers: Record<string, string> = { ...plainHeaders(type), "Content-Security-Policy": FILE_CSP };
    delete headers["X-Frame-Options"];
    return this.send(res, 200, headers, body);
  }
}
