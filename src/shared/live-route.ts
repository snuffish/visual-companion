// Routed origins: the app in the Live pane often calls a second local server (its API on another port).
// The page runs on the live origin, so those calls would be cross-origin there: refused by the server's
// CORS and, being cross-site from 127.0.0.1, sent without the app's SameSite cookies. The live runtime
// rewrites them onto the live port under ROUTE_PREFIX, and the live port forwards each one to that
// server once the user has allowed its origin. No DOM types: the server imports this file.

export const LOOPBACK_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

/** The live port's path for a routed origin: `/__vc/to/<scheme>/<host>/<port>` and the request path. */
export const ROUTE_PREFIX = "/__vc/to/";

const isLoopback = (u: URL) => LOOPBACK_HOSTS.includes(u.hostname);
const httpScheme = (protocol: string) => (protocol === "wss:" || protocol === "https:" ? "https" : "http");
const defaultPort = (scheme: string) => (scheme === "https" ? "443" : "80");

/** A URL's port, or its scheme's default. */
export const portOf = (u: URL) => Number(u.port || (u.protocol === "https:" ? 443 : 80));

/**
 * A page vc may load (Compare, Live, `vc check --url`): a plain http(s) URL with no user name or
 * password, and a hostname that is exactly localhost, 127.0.0.1 or [::1]. Returns the parsed URL or
 * throws with the reason. Each caller refuses vc's own ports itself.
 */
export function checkLocalUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`"${raw}" is not a URL`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`url must be http or https, got ${u.protocol}`);
  if (u.username || u.password) throw new Error("url must not carry a user name or password");
  if (!isLoopback(u)) throw new Error(`url must be on this machine (localhost, 127.0.0.1 or [::1]), got ${u.hostname}`);
  return u;
}

/** `localhost:5173` and `127.0.0.1:5173` are one server: the key both share (ws(s) counts as http(s)). */
export function loopbackKey(u: URL): string {
  const scheme = httpScheme(u.protocol);
  return `${scheme}://${isLoopback(u) ? "loopback" : u.hostname}:${u.port || defaultPort(scheme)}`;
}

/** The routed path of `u` on the live port; its query and hash are kept. */
export function routePath(u: URL): string {
  const scheme = httpScheme(u.protocol);
  return `${ROUTE_PREFIX}${scheme}/${u.hostname}/${u.port || defaultPort(scheme)}${u.pathname}${u.search}${u.hash}`;
}

/**
 * The origin and path a routed request is for, or null when `path` (a request target: path and query)
 * is not a well-formed route to a loopback origin.
 */
export function parseRoute(path: string): { origin: URL; path: string } | null {
  if (!path.startsWith(ROUTE_PREFIX)) return null;
  const m = /^(https?)\/(localhost|127\.0\.0\.1|\[::1\])\/(\d{1,5})(?=[/?]|$)(.*)$/s.exec(path.slice(ROUTE_PREFIX.length));
  if (!m) return null;
  const port = Number(m[3]);
  if (port < 1 || port > 65535) return null;
  const tail = m[4]!;
  return { origin: new URL(`${m[1]}://${m[2]}:${port}`), path: tail.startsWith("/") ? tail : `/${tail}` };
}

/**
 * Where the page should really send a request for `raw`: unchanged when it is not on this machine or
 * already on the live origin; the live origin's own path when it names the app's origin; else the
 * routed path on the live port. `ws` keeps a WebSocket's scheme.
 */
export function routeUrl(raw: string | URL, base: string, liveOrigin: string, appOrigin: string): string {
  let u: URL;
  try {
    u = new URL(String(raw), base);
  } catch {
    return String(raw);
  }
  const ws = u.protocol === "ws:" || u.protocol === "wss:";
  if (!ws && u.protocol !== "http:" && u.protocol !== "https:") return String(raw);
  if (!isLoopback(u)) return String(raw);
  const live = new URL(liveOrigin);
  if (loopbackKey(u) === loopbackKey(live)) return String(raw);
  const at = (path: string) => `${ws ? (live.protocol === "https:" ? "wss:" : "ws:") : live.protocol}//${live.host}${path}`;
  if (loopbackKey(u) === loopbackKey(new URL(appOrigin))) return at(u.pathname + u.search + u.hash);
  return at(routePath(u));
}
