import { describe, expect, it, vi } from "vitest";
import { installRouting } from "../../src/runtime/live-route";
import { parseRoute, routePath, routeUrl } from "../../src/shared/live-route";

const LIVE = "http://127.0.0.1:7000";
const APP = "http://localhost:5681";
const to = (raw: string) => routeUrl(raw, `${LIVE}/login`, LIVE, APP);

describe("live-route: which calls go through the live port", () => {
  it("routes another local server, keeps the app's own URLs on the live origin and leaves the rest alone", () => {
    expect(to("http://localhost:5033/auth/login?x=1")).toBe(`${LIVE}/__vc/to/http/localhost/5033/auth/login?x=1`);
    expect(to("http://127.0.0.1:5033/a")).toBe(`${LIVE}/__vc/to/http/127.0.0.1/5033/a`);
    expect(to("ws://localhost:5033/realtime/account")).toBe("ws://127.0.0.1:7000/__vc/to/http/localhost/5033/realtime/account");
    expect(to("https://[::1]:8443/x")).toBe(`${LIVE}/__vc/to/https/[::1]/8443/x`);
    // The app's own origin, written either way, is the live origin's path.
    expect(to("http://127.0.0.1:5681/assets/a.js")).toBe(`${LIVE}/assets/a.js`);
    expect(to("http://localhost:5681/")).toBe(`${LIVE}/`);
    for (const same of ["/api/x", "api/x", `${LIVE}/x`, "https://cdn.example/a.js", "data:text/plain,x", "blob:http://127.0.0.1:7000/u", "not a url::"]) expect(to(same)).toBe(same);
  });

  it("reads a route back only for a loopback origin, keeping the path and query", () => {
    expect(parseRoute("/__vc/to/http/localhost/5033/auth/login?x=1")).toEqual({ origin: new URL("http://localhost:5033"), path: "/auth/login?x=1" });
    expect(parseRoute("/__vc/to/https/[::1]/8443")).toEqual({ origin: new URL("https://[::1]:8443"), path: "/" });
    expect(parseRoute("/__vc/to/http/127.0.0.1/5033?x")).toEqual({ origin: new URL("http://127.0.0.1:5033"), path: "/?x" });
    for (const bad of ["/__vc/to/http/example.com/80/", "/__vc/to/ftp/localhost/21/", "/__vc/to/http/localhost/99999/", "/__vc/to/http/localhost/50a/", "/__vc/to/http/localhost.evil/80/", "/other"]) expect(parseRoute(bad)).toBeNull();
    const u = new URL("http://localhost:5033/a/b?c=1");
    expect(parseRoute(routePath(u))).toEqual({ origin: new URL("http://localhost:5033"), path: "/a/b?c=1" });
  });
});

describe("live-route: the page's calls", () => {
  function fakeWindow() {
    const fetched: string[] = [];
    const opened: string[] = [];
    const sockets: string[] = [];
    const beacons: string[] = [];
    class XHR {
      open(_m: string, url: string | URL) {
        opened.push(String(url));
      }
    }
    class WS {
      static OPEN = 1;
      constructor(url: string | URL) {
        sockets.push(String(url));
      }
    }
    class ES {
      constructor(url: string | URL) {
        sockets.push(String(url));
      }
    }
    const win = {
      document: { baseURI: `${LIVE}/login` },
      location: { origin: LIVE },
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        fetched.push(input instanceof Request ? `${input.method} ${input.url} ${await input.text()} ${input.headers.get("x-xsrf-token")}` : String(input));
        return new Response("ok");
      }),
      Request,
      URL,
      XMLHttpRequest: XHR,
      WebSocket: WS,
      EventSource: ES,
      navigator: { sendBeacon: (url: string | URL) => (beacons.push(String(url)), true) },
    };
    installRouting(win as never, APP);
    return { win: win as unknown as Window & typeof globalThis, fetched, opened, sockets, beacons };
  }

  it("fetch, XHR, WebSocket, EventSource and sendBeacon to the API go through the live port", async () => {
    const { win, fetched, opened, sockets, beacons } = fakeWindow();
    await win.fetch("http://localhost:5033/auth/login", { method: "POST" });
    await win.fetch(new URL("http://localhost:5033/u"));
    // A Request moves with its body read out (Chrome sends a streamed body only over HTTP/2) and its headers.
    await win.fetch(new Request("http://localhost:5033/r", { method: "PUT", body: "x", headers: { "X-XSRF-TOKEN": "t" } }));
    await win.fetch(new Request(`${LIVE}/kept`));
    await win.fetch("/same-origin");
    new win.XMLHttpRequest().open("GET", "http://localhost:5033/x");
    const ws = new win.WebSocket("ws://localhost:5033/realtime/account");
    new win.EventSource("http://localhost:5033/events");
    win.navigator.sendBeacon("http://localhost:5033/b");
    expect(fetched).toEqual([`${LIVE}/__vc/to/http/localhost/5033/auth/login`, `${LIVE}/__vc/to/http/localhost/5033/u`, `PUT ${LIVE}/__vc/to/http/localhost/5033/r x t`, `GET ${LIVE}/kept  null`, "/same-origin"]);
    expect(opened).toEqual([`${LIVE}/__vc/to/http/localhost/5033/x`]);
    expect(sockets).toEqual(["ws://127.0.0.1:7000/__vc/to/http/localhost/5033/realtime/account", `${LIVE}/__vc/to/http/localhost/5033/events`]);
    expect(beacons).toEqual([`${LIVE}/__vc/to/http/localhost/5033/b`]);
    // The routed WebSocket is still a WebSocket to the app.
    expect((win.WebSocket as unknown as { OPEN: number }).OPEN).toBe(1);
    expect(ws).toBeInstanceOf(win.WebSocket);
  });
});
