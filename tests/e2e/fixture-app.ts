import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

/**
 * A dev-server stand-in for the Live pane's end-to-end tests: pages that refuse to be framed
 * (X-Frame-Options DENY, frame-ancestors 'none', a strict CSP), a script, and a reload WebSocket
 * like Vite's: the page connects to its own host and reloads when told to.
 */
export type FixtureApp = { port: number; url: string; origin: string; reload: () => void; sockets: () => number; close: () => Promise<void> };

const PAGE = (title: string, body: string) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="/app.css"><script src="/app.js" defer></script></head>
<body>${body}</body></html>`;

export async function fixtureApp(): Promise<FixtureApp> {
  const sockets = new Set<WebSocket>();
  let loads = 0;
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    const headers = {
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' ws:; frame-ancestors 'none'",
    };
    if (path === "/app.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      return res.end(`
const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/__hmr");
ws.onopen = () => { document.body.dataset.ws = "open"; };
ws.onmessage = (e) => { if (e.data === "reload") location.reload(); };
document.querySelector("#go")?.addEventListener("click", () => history.pushState({}, "", "/settings?tab=2"));
`);
    }
    if (path === "/app.css") {
      res.writeHead(200, { "Content-Type": "text/css" });
      return res.end(`body{font:15px system-ui,sans-serif;margin:0;color:#1d1d1f;background:#fff}
header{background:#1d3557;color:#fff;padding:14px 20px;display:flex;justify-content:space-between;align-items:center}
header a{color:#fff}main{padding:20px}.card{border:1px solid #d1d1d6;border-radius:10px;padding:16px;max-width:520px}
.save{background:#e63946;color:#fff;border:0;border-radius:6px;padding:8px 14px;font-weight:600}
html.dark body{background:#111;color:#eee}html.dark .card{border-color:#444}`);
    }
    if (path === "/") {
      loads++;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", ...headers });
      return res.end(
        PAGE(
          "Fixture app",
          `<header><b>Acme settings</b><nav><a href="/settings">Settings</a></nav></header>
<main><div class="card"><h1 data-source="src/pages/Home.tsx:12:5">Welcome back</h1><p class="lead">Load ${loads}</p>
<button class="save" data-inspector-relative-path="src/components/SaveButton.tsx" data-inspector-line="8" data-inspector-column="3">Save changes</button>
<button id="go" type="button">Go to settings</button></div></main>`,
        ),
      );
    }
    if (path === "/settings") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", ...headers });
      return res.end(PAGE("Settings", `<header><b>Acme settings</b></header><main><div class="card"><h1>Settings</h1><label>Name <input name="name"></label></div></main>`));
    }
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  });
  const wss = new WebSocketServer({ server, path: "/__hmr" });
  wss.on("connection", (ws) => {
    sockets.add(ws);
    ws.on("close", () => sockets.delete(ws));
  });
  const port = await new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  return {
    port,
    url: `http://localhost:${port}/`,
    origin: `http://localhost:${port}`,
    reload: () => sockets.forEach((s) => s.send("reload")),
    sockets: () => sockets.size,
    close: async () => {
      for (const s of sockets) s.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
