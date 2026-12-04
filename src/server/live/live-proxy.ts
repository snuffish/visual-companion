import { randomBytes } from "node:crypto";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import type { Duplex } from "node:stream";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import { pathnameOf } from "../http/auth.js";

export const LIVE_HOST = "127.0.0.1";

/** vc's own path on the live port: the live runtime is served here and never forwarded. */
export const LIVE_PREFIX = "/__vc/";
export const LIVE_RUNTIME_PATH = `${LIVE_PREFIX}live.js`;

/** Largest HTML page the proxy buffers to add the runtime; a larger one passes through unchanged. */
export const LIVE_HTML_MAX = 10 * 1024 * 1024;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** `localhost:5173` and `127.0.0.1:5173` are one server: the key both share. */
export function loopbackKey(u: URL): string {
  const port = u.port || (u.protocol === "https:" ? "443" : "80");
  return `${u.protocol}//${LOOPBACK.has(u.hostname) ? "loopback" : u.hostname}:${port}`;
}

const portOf = (u: URL) => Number(u.port || (u.protocol === "https:" ? 443 : 80));

/**
 * A URL the Live pane may open: http(s), no user name or password, hostname exactly localhost,
 * 127.0.0.1 or [::1], and never one of vc's own ports. Returns the parsed URL or throws with the reason.
 */
export function checkLiveUrl(raw: string, reservedPorts: number[]): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`"${raw}" is not a URL`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`url must be http or https, got ${u.protocol}`);
  if (u.username || u.password) throw new Error("url must not carry a user name or password");
  if (!LOOPBACK.has(u.hostname)) throw new Error(`url must be on this machine (localhost, 127.0.0.1 or [::1]), got ${u.hostname}`);
  if (reservedPorts.includes(portOf(u))) throw new Error("url is one of vc's own ports; point it at your app");
  return u;
}

/** Hop-by-hop headers (RFC 9110 7.6.1) and the ones the proxy sets itself. */
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host"]);

/**
 * Who may use the live port. Host must name it (no DNS rebinding); a browser request from another
 * site (Origin not the live origin, or Sec-Fetch-Site cross-site) is refused, so no page can reach the
 * user's app through vc with the app's own Origin. The pane frames it from vc's app port: same-site.
 */
export function liveRequestAllowed(headers: IncomingHttpHeaders, livePort: number): boolean {
  const host = headers.host;
  if (host !== `127.0.0.1:${livePort}` && host !== `localhost:${livePort}`) return false;
  const origin = headers.origin;
  if (origin !== undefined && origin !== `http://${host}`) return false;
  const site = headers["sec-fetch-site"];
  return site === undefined || site === "same-origin" || site === "same-site" || site === "none";
}

/** Request headers for the app: Host, Origin and Referer as if the browser had loaded the app itself. */
export function upstreamHeaders(headers: IncomingHttpHeaders, target: URL, liveOrigin: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined || HOP.has(k)) continue;
    out[k] = v;
  }
  out.host = target.host;
  if (typeof out.origin === "string") out.origin = target.origin;
  if (typeof out.referer === "string" && out.referer.startsWith(liveOrigin)) out.referer = target.origin + out.referer.slice(liveOrigin.length);
  // The page is decoded to add the runtime; ask for it plain (zlib handles a server that compresses anyway).
  out["accept-encoding"] = "identity";
  return out;
}

/**
 * A `Location` the browser may follow: the same path on the live port when it points at the app's own
 * origin (localhost and 127.0.0.1 alike, or relative), null when it leaves the app. Always absolute on
 * the live origin, so a path like `//elsewhere` cannot turn into another host.
 */
export function rewriteLocation(location: string, target: URL, liveOrigin: string): string | null {
  let u: URL;
  try {
    u = new URL(location, target);
  } catch {
    return null;
  }
  if (loopbackKey(u) !== loopbackKey(target)) return null;
  return liveOrigin + u.pathname + u.search + u.hash;
}

/** `Domain=localhost` would not match 127.0.0.1: a cookie the app sets stays a host cookie of the live port. */
export function rewriteSetCookie(cookie: string): string {
  return cookie.replace(/;\s*domain=[^;]*/gi, "");
}

/**
 * The app's CSP, changed for the pane: its own `frame-ancestors` gives way to vc's app origins, and
 * where `script-src` (or `default-src`) would refuse the runtime, its nonce and the live origin are added.
 * Nothing else is loosened.
 */
export function rewriteCsp(csp: string, appOrigins: string[], nonce: string): string {
  const directives = csp
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .filter((d) => !/^frame-ancestors\b/i.test(d));
  const has = (name: string) => directives.findIndex((d) => d.toLowerCase().split(/\s+/)[0] === name);
  const idx = has("script-src-elem") >= 0 ? has("script-src-elem") : has("script-src") >= 0 ? has("script-src") : has("default-src");
  if (idx >= 0) {
    const d = directives[idx]!;
    const strict = /'nonce-|'sha(256|384|512)-|'strict-dynamic'/i.test(d);
    const self = /(^|\s)'self'(\s|$)/i.test(d);
    if (/(^|\s)'none'(\s|$)/i.test(d)) directives[idx] = d.replace(/'none'/i, `'self' 'nonce-${nonce}'`);
    else if (strict) directives[idx] = `${d} 'nonce-${nonce}'`;
    else if (!self) directives[idx] = `${d} 'self'`;
  }
  directives.push(`frame-ancestors ${appOrigins.join(" ")}`);
  return directives.join("; ");
}

/** Adds the live runtime as the last script of `<head>` (else first in the document). */
export function injectRuntime(html: string, nonce: string): string {
  const tag = `<script src="${LIVE_RUNTIME_PATH}" nonce="${nonce}" data-vc-live></script>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${tag}</head>`);
  if (/<body[^>]*>/i.test(html)) return html.replace(/<body[^>]*>/i, (m) => `${tag}${m}`);
  return tag + html;
}

/** Response headers for the pane: X-Frame-Options gone, the CSP rewritten, cookies kept on this host. */
export function downstreamHeaders(headers: IncomingHttpHeaders, opts: { appOrigins: string[]; nonce: string; dropLength: boolean }): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined || HOP.has(k) || k === "x-frame-options" || k === "content-security-policy-report-only") continue;
    if (opts.dropLength && (k === "content-length" || k === "content-encoding" || k === "etag")) continue;
    if (k === "content-security-policy") out[k] = (Array.isArray(v) ? v : [v]).map((c) => rewriteCsp(c, opts.appOrigins, opts.nonce));
    else if (k === "set-cookie") out[k] = (Array.isArray(v) ? v : [v]).map(rewriteSetCookie);
    else out[k] = v;
  }
  if (!out["content-security-policy"]) out["content-security-policy"] = `frame-ancestors ${opts.appOrigins.join(" ")}`;
  return out;
}

function decode(body: Buffer, encoding: string | undefined): Buffer {
  const e = (encoding ?? "").trim().toLowerCase();
  if (!e || e === "identity") return body;
  if (e === "gzip" || e === "x-gzip") return gunzipSync(body);
  if (e === "deflate") return inflateSync(body);
  if (e === "br") return brotliDecompressSync(body);
  throw new Error(`unknown content-encoding ${e}`);
}

const page = (title: string, text: string) =>
  `<!DOCTYPE html><meta charset="utf-8"><title>${title}</title><body style="font:14px system-ui,sans-serif;padding:24px;color:#1d1d1f"><h3 style="margin:0 0 8px">${title}</h3><p>${text}</p>`;

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export type LiveProxyOptions = {
  /** The live runtime (dist/runtime/live.js); throws when the build is missing. */
  runtimeJs: () => string;
  /** vc's app origins: the only ones that may frame the live port. */
  appOrigins: () => string[];
  /** vc's own ports (app, screens): never forwarded to, whatever the target says. */
  reservedPorts: () => number[];
};

/**
 * The live port: a loopback listener that serves the one app the user approved, so the Live pane can
 * frame it. It forwards HTTP and WebSocket requests to that origin only, strips X-Frame-Options and the
 * app's `frame-ancestors` (vc's app origins take their place), and adds the live runtime to every page.
 * With no target, or for vc's own ports, it forwards nothing.
 */
export class LiveProxy {
  readonly server: Server;
  private port = 0;
  private target: URL | null = null;

  constructor(private opts: LiveProxyOptions) {
    this.server = createServer((req, res) => this.onRequest(req, res));
    this.server.on("upgrade", (req, socket, head) => this.onUpgrade(req, socket, head));
  }

  async listen(): Promise<number> {
    this.port = await new Promise<number>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, LIVE_HOST, () => resolve((this.server.address() as AddressInfo).port));
    });
    return this.port;
  }

  get livePort(): number {
    return this.port;
  }

  get origin(): string {
    return `http://${LIVE_HOST}:${this.port}`;
  }

  /** The approved app origin it forwards to, or null. */
  get targetOrigin(): string | null {
    return this.target?.origin ?? null;
  }

  /** Points the live port at `url`'s origin (already checked and approved), or at nothing. */
  setTarget(url: URL | null): void {
    this.target = url ? new URL(url.origin) : null;
  }

  /** The URL that frames `url` (on the target origin) through the live port. */
  frameUrl(url: URL): string {
    return `${this.origin}${url.pathname}${url.search}${url.hash}`;
  }

  async close(): Promise<void> {
    this.server.closeAllConnections?.();
    if (this.server.listening) await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** The target, unless it is one of vc's own ports (checked on every request, not only when set). */
  private forwardTo(): URL | null {
    const t = this.target;
    if (!t) return null;
    const ports = [...this.opts.reservedPorts(), this.port];
    return ports.includes(portOf(t)) ? null : t;
  }

  private reply(res: ServerResponse, status: number, title: string, text: string): void {
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors ${this.opts.appOrigins().join(" ")}` });
    res.end(page(title, text));
  }

  private onRequest(req: IncomingMessage, res: ServerResponse): void {
    if (!liveRequestAllowed(req.headers, this.port)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      return void res.end("Forbidden");
    }
    const path = pathnameOf(req.url ?? "/");
    if (path.startsWith(LIVE_PREFIX)) {
      if (path !== LIVE_RUNTIME_PATH || (req.method !== "GET" && req.method !== "HEAD")) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return void res.end("Not found");
      }
      let js: string;
      try {
        js = this.opts.runtimeJs();
      } catch {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        return void res.end("dist/runtime is missing: run `npm run build`.");
      }
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" });
      return void res.end(js);
    }
    const target = this.forwardTo();
    if (!target) return this.reply(res, 503, "No app open", "vc forwards this port only to the app you opened in the Live pane.");

    const send = target.protocol === "https:" ? httpsRequest : httpRequest;
    const up = send(
      {
        protocol: target.protocol,
        hostname: target.hostname === "[::1]" ? "::1" : target.hostname,
        port: portOf(target),
        method: req.method,
        path: req.url ?? "/",
        headers: upstreamHeaders(req.headers, target, this.origin),
        // A dev server on this machine with its own certificate.
        ...(target.protocol === "https:" ? { rejectUnauthorized: false } : {}),
      },
      (upRes) => this.onResponse(req, res, upRes, target),
    );
    up.on("error", (e) => {
      if (!res.headersSent) this.reply(res, 502, "The app did not answer", `${escapeHtml(target.origin)}: ${escapeHtml(e.message)}. Is its dev server running?`);
      else res.destroy();
    });
    req.pipe(up);
  }

  private onResponse(req: IncomingMessage, res: ServerResponse, upRes: IncomingMessage, target: URL): void {
    const status = upRes.statusCode ?? 502;
    const nonce = randomBytes(16).toString("base64");
    const appOrigins = this.opts.appOrigins();
    const location = upRes.headers.location;
    if (location !== undefined) {
      const to = rewriteLocation(location, target, this.origin);
      if (to === null) {
        upRes.resume();
        return this.reply(res, 502, "Redirect refused", `The app redirected to ${escapeHtml(location)}, off ${escapeHtml(target.origin)}. vc only shows the origin you approved.`);
      }
      upRes.headers.location = to;
    }
    const type = String(upRes.headers["content-type"] ?? "");
    const dest = req.headers["sec-fetch-dest"];
    const isPage = /^text\/html\b/i.test(type) && req.method !== "HEAD" && (dest === undefined || dest === "document" || dest === "iframe");
    const length = Number(upRes.headers["content-length"] ?? 0);
    if (!isPage || length > LIVE_HTML_MAX) {
      res.writeHead(status, downstreamHeaders(upRes.headers, { appOrigins, nonce, dropLength: false }));
      upRes.pipe(res);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let passed = false;
    upRes.on("data", (c: Buffer) => {
      if (passed) return;
      size += c.length;
      chunks.push(c);
      if (size > LIVE_HTML_MAX) {
        // Too big to rewrite: send what came so far and the rest as is.
        passed = true;
        res.writeHead(status, downstreamHeaders(upRes.headers, { appOrigins, nonce, dropLength: false }));
        res.write(Buffer.concat(chunks));
        upRes.pipe(res);
      }
    });
    upRes.on("end", () => {
      if (passed) return;
      let body: Buffer;
      try {
        body = Buffer.from(injectRuntime(decode(Buffer.concat(chunks), upRes.headers["content-encoding"] as string | undefined).toString("utf8"), nonce), "utf8");
      } catch (e) {
        return this.reply(res, 502, "The page could not be read", escapeHtml((e as Error).message));
      }
      res.writeHead(status, { ...downstreamHeaders(upRes.headers, { appOrigins, nonce, dropLength: true }), "content-length": String(body.length) });
      res.end(body);
    });
    upRes.on("error", () => res.destroy());
  }

  /** WebSocket (a dev server's reload channel): the same checks, then the two sockets piped together. */
  private onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const refuse = (status: string) => {
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    const target = this.forwardTo();
    if (!liveRequestAllowed(req.headers, this.port)) return refuse("403 Forbidden");
    if (!target || pathnameOf(req.url ?? "/").startsWith(LIVE_PREFIX)) return refuse("404 Not Found");
    const headers = upstreamHeaders(req.headers, target, this.origin);
    delete headers["accept-encoding"];
    headers.connection = "Upgrade";
    headers.upgrade = String(req.headers.upgrade ?? "websocket");
    const send = target.protocol === "https:" ? httpsRequest : httpRequest;
    const up = send({
      protocol: target.protocol,
      hostname: target.hostname === "[::1]" ? "::1" : target.hostname,
      port: portOf(target),
      method: "GET",
      path: req.url ?? "/",
      headers,
      ...(target.protocol === "https:" ? { rejectUnauthorized: false } : {}),
    });
    up.on("upgrade", (upRes, upSocket: Socket, upHead) => {
      const lines = [`HTTP/1.1 ${upRes.statusCode ?? 101} ${upRes.statusMessage ?? "Switching Protocols"}`];
      for (let i = 0; i < upRes.rawHeaders.length; i += 2) lines.push(`${upRes.rawHeaders[i]}: ${upRes.rawHeaders[i + 1]}`);
      socket.write(lines.join("\r\n") + "\r\n\r\n");
      if (upHead.length) socket.write(upHead);
      if (head.length) upSocket.write(head);
      upSocket.pipe(socket).pipe(upSocket);
      const end = () => {
        upSocket.destroy();
        socket.destroy();
      };
      upSocket.on("error", end);
      socket.on("error", end);
      upSocket.on("close", end);
      socket.on("close", end);
    });
    up.on("response", (upRes) => {
      // The app refused the upgrade: pass its status on and close.
      upRes.resume();
      refuse(`${upRes.statusCode ?? 502} ${upRes.statusMessage ?? "Bad Gateway"}`);
    });
    up.on("error", () => refuse("502 Bad Gateway"));
    up.end();
  }
}
