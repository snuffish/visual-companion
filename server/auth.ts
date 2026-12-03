import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";

export function newSecret(): string {
  return randomBytes(24).toString("base64url");
}

/** Constant-time string compare (ported from server.cjs:270-275). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function queryKey(url: string): string | null {
  const q = url.indexOf("?");
  if (q < 0) return null;
  return new URLSearchParams(url.slice(q + 1)).get("key");
}

export function pathnameOf(url: string): string {
  const q = url.indexOf("?");
  return q >= 0 ? url.slice(0, q) : url;
}

/**
 * WebSocket upgrade guard (server.cjs:326-332, tightened): Host must be this loopback port,
 * and Origin, when sent, must be exactly that host. `null` and foreign origins are refused.
 */
export function isAllowedOrigin(headers: IncomingHttpHeaders, port: number): boolean {
  const host = headers.host;
  if (!host || (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)) return false;
  const origin = headers.origin;
  if (origin === undefined) return true;
  return origin === `http://${host}`;
}

const BASE_HEADERS = {
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

/** The app page: never framed by anyone (server.cjs:315-324). */
export function appHeaders(contentType: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...BASE_HEADERS,
    "Content-Type": contentType,
    "X-Frame-Options": "DENY",
    "Content-Security-Policy":
      "default-src 'self'; frame-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    ...extra,
  };
}

/** The bootstrap page: one inline script, allowed by nonce. */
export function bootstrapHeaders(nonce: string): Record<string, string> {
  return {
    ...BASE_HEADERS,
    "Content-Type": "text/html; charset=utf-8",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'`,
  };
}

/** Screen route: framed only by the app, scripts only by nonce, no network. */
/**
 * `origin` is the server's own `http://127.0.0.1:<port>`. The screen frame is sandboxed without
 * allow-same-origin, so its origin is opaque and `'self'` matches nothing: images must name the origin.
 */
export function screenHeaders(nonce: string, origin: string): Record<string, string> {
  return {
    ...BASE_HEADERS,
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy":
      `default-src 'none'; img-src ${origin} data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; ` +
      "connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
  };
}

export function plainHeaders(contentType = "text/plain; charset=utf-8"): Record<string, string> {
  return { ...BASE_HEADERS, "Content-Type": contentType, "X-Frame-Options": "DENY" };
}
