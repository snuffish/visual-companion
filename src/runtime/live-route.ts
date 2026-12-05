// Routes the app's calls to its other local servers (its API on another port) through the live port,
// as src/shared/live-route.ts describes. Installed before the app's own scripts run, so a client that
// keeps a reference to fetch or WebSocket gets the routed one. Calls off this machine are untouched.
import { routeUrl } from "../shared/live-route";

type Win = Window & typeof globalThis;

export function installRouting(win: Win, appOrigin: string): void {
  const to = (raw: string | URL) => routeUrl(raw, win.document.baseURI, win.location.origin, appOrigin);

  const fetch = win.fetch?.bind(win);
  if (fetch) {
    win.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (input instanceof win.Request) {
        const url = to(input.url);
        return url === input.url ? fetch(input, init) : moved(input, url).then((r) => fetch(r, init));
      }
      return fetch(typeof input === "string" || input instanceof win.URL ? to(input) : input, init);
    }) as typeof win.fetch;
  }

  /**
   * `req` at `url`. `new Request(url, req)` would turn a body into a stream, which Chrome sends only
   * over HTTP/2 (ERR_ALPN_NEGOTIATION_FAILED on the live port): the body is read first. RTK Query's
   * fetchBaseQuery hands fetch a Request, so this is its every POST.
   */
  async function moved(req: Request, url: string): Promise<Request> {
    const body = req.body === null ? null : await req.arrayBuffer();
    return new win.Request(url, {
      method: req.method,
      headers: req.headers,
      body,
      ...(req.mode === "navigate" ? {} : { mode: req.mode }),
      credentials: req.credentials,
      cache: req.cache,
      redirect: req.redirect,
      referrer: req.referrer,
      referrerPolicy: req.referrerPolicy,
      integrity: req.integrity,
      keepalive: req.keepalive,
      signal: req.signal,
    });
  }

  const open = win.XMLHttpRequest?.prototype.open as ((this: XMLHttpRequest, ...args: unknown[]) => void) | undefined;
  if (open) {
    win.XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
      return open.call(this, method, to(url), ...rest);
    } as XMLHttpRequest["open"];
  }

  const WebSocket = win.WebSocket;
  if (WebSocket) {
    win.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(to(url), protocols);
      }
    } as typeof win.WebSocket;
  }

  const EventSource = win.EventSource;
  if (EventSource) {
    win.EventSource = class extends EventSource {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(to(url), init);
      }
    } as typeof win.EventSource;
  }

  const beacon = win.navigator.sendBeacon?.bind(win.navigator);
  if (beacon) win.navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => beacon(to(url), data);
}
