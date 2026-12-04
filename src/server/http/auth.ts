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

export function pathnameOf(url: string): string {
  const q = url.indexOf("?");
  return q >= 0 ? url.slice(0, q) : url;
}

/** Host must be this loopback port: refuses DNS-rebinding pages that reach 127.0.0.1 under another name. */
export function isAllowedHost(headers: IncomingHttpHeaders, port: number): boolean {
  const host = headers.host;
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

/**
 * WebSocket upgrade guard (server.cjs:326-332, tightened): Host must be this loopback port,
 * and Origin, when sent, must be exactly that host. `null` and foreign origins are refused.
 * With no session key, this is what keeps other sites in the browser off the socket.
 */
export function isAllowedOrigin(headers: IncomingHttpHeaders, port: number): boolean {
  if (!isAllowedHost(headers, port)) return false;
  const host = headers.host;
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

/**
 * The app page: never framed by anyone (server.cjs:315-324). `frameOrigins` are the screen listener's
 * origin and the live port's: the only places frames load from.
 */
export function appHeaders(contentType: string, frameOrigins: string | string[], extra: Record<string, string> = {}): Record<string, string> {
  const frames = (Array.isArray(frameOrigins) ? frameOrigins : [frameOrigins]).join(" ");
  return {
    ...BASE_HEADERS,
    "Content-Type": contentType,
    "X-Frame-Options": "DENY",
    "Content-Security-Policy":
      `default-src 'self'; frame-src 'self' ${frames}; img-src 'self' data:; style-src 'self' 'unsafe-inline'; ` +
      "script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    ...extra,
  };
}

/**
 * Screen route, served from its own port so the frame is cross-origin to the app without a
 * `sandbox` attribute (the Claude desktop app's browser never loads sandboxed iframes, 2026-12-03).
 * Framed only by the app's origins (`appOrigins`), scripts only by nonce, no network.
 * The app frames it from another port, so CORP is same-site rather than same-origin.
 */
export function screenHeaders(nonce: string, appOrigins: string[]): Record<string, string> {
  return {
    ...BASE_HEADERS,
    "Content-Type": "text/html; charset=utf-8",
    "Cross-Origin-Resource-Policy": "same-site",
    "Content-Security-Policy":
      `default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; ` +
      `connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${appOrigins.join(" ")}`,
  };
}

export function plainHeaders(contentType = "text/plain; charset=utf-8"): Record<string, string> {
  return { ...BASE_HEADERS, "Content-Type": contentType, "X-Frame-Options": "DENY" };
}
