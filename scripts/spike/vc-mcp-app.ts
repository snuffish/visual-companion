// E2 spike (not for merge as is): one vc screen as an MCP App, outside vc's own agent.
//
//   npx tsx scripts/spike/vc-mcp-app.ts            stdio (Claude desktop, VS Code)
//   npx tsx scripts/spike/vc-mcp-app.ts --http 3001  Streamable HTTP on 127.0.0.1 (the reference host)
//
// Tools:
//   show_card({html, title?, wait?})  model-visible; _meta.ui.resourceUri = ui://vc/card. The host renders
//                                     the resource and hands it `html` as tool input. wait (default true)
//                                     holds the call until the user presses Send, as vc's show_screen does.
//   submit_card({card, result})       app-only (visibility ["app"]): the View's Send. The result is checked
//                                     with vc's own checkScreenResult and answers the show_card call.
//   show_surface_card({title?, messages})  S4: the same card as A2UI messages, ui://vc/a2ui-card.
//
// No vc server, hub or agent is involved. HTML comes only from the tool call; nothing else is served.
// Needs `npm run build` (dist/runtime) and `npx tsx scripts/spike/build.ts` (out/*.js) first.

import { readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { join } from "node:path";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer, type CallToolResult, type ReadResourceResult } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { z } from "zod";
import { checkScreenResult } from "../../src/server/session/caps.js";
import { checkMessages } from "../../src/server/surfaces/catalog.js";
import { VC_CATALOG_ID } from "../../src/shared/surface-catalog.js";
import { fnv1a } from "./hash.js";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..");
const CARD_URI = "ui://vc/card";
const SURFACE_URI = "ui://vc/a2ui-card";
/** How long a waiting show_card holds before it gives up (a host may time out sooner). */
const WAIT_MS = 30 * 60_000;

const log = (...a: unknown[]) => console.error("[vc-mcp-app]", ...a);
const text = (v: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(v) }] });

/** show_card calls waiting for Send, by the hash of their html; oldest first. Module-level: HTTP mode makes a server per request. */
const waiting = new Map<string, ((r: unknown) => void)[]>();

/** vc's runtime as shipped, with its auto-start turned off: it would post to window.parent; the adapter installs it. */
function runtimeScript(): string {
  const js = readFileSync(join(ROOT, "dist", "runtime", "runtime.js"), "utf8");
  // The bundle's only `window` uses are its auto-start guard (`window.parent !== window`); a stand-in
  // whose parent is itself skips it. `vcRuntime` is the IIFE's export (install, summarize, ...).
  return `var __vcStub = {}; __vcStub.parent = __vcStub;\nwindow.__vcRuntime = (function (window) {\n${js}\n;return vcRuntime;\n})(__vcStub);`;
}
const inline = (js: string) => js.replace(/<\/script/gi, "<\\/script");

function cardHtml(): string {
  const css = readFileSync(join(ROOT, "dist", "runtime", "frame.css"), "utf8");
  const adapter = readFileSync(join(HERE, "out", "card-view.js"), "utf8");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light">
<style>${css}</style>
<style>
  html, body { background: var(--bg-primary); }
  #vc-screen:empty::before { content: "Waiting for the card…"; color: var(--text-secondary); }
  .vcx-bar { position: sticky; bottom: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 1.5rem; background: var(--bg-secondary); border-top: 1px solid var(--border); font-size: 13px; }
  .vcx-bar[hidden] { display: none; }
  .vcx-summary { flex: 1 1 200px; color: var(--text-secondary); min-width: 0; }
  .vcx-note { flex: 1 1 100%; order: -1; width: 100%; box-sizing: border-box; font: inherit; padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; resize: vertical; }
  .vcx-bar button { font: inherit; padding: 5px 12px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg-secondary); color: var(--text-primary); cursor: pointer; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .vcx-bar button[aria-pressed="true"] { background: #e8f4fd; border-color: #0071e3; }
  .vcx-bar button.vcx-send { background: #0071e3; border-color: #0071e3; color: #fff; font-weight: 600; }
  .vcx-bar button:disabled { opacity: .5; cursor: default; }
  .vcx-bar kbd { font: 11px ui-monospace, monospace; border: 1px solid var(--border); border-radius: 3px; padding: 0 4px; color: var(--text-secondary); background: var(--bg-primary); }
  .vcx-status { color: var(--success); font-weight: 600; }
  body.vcx-sent #vc-screen { opacity: .6; pointer-events: none; }
</style></head><body>
<main id="vc-screen"></main>
<div class="vcx-bar" id="vcx-bar" hidden>
  <textarea class="vcx-note" id="vcx-note" rows="1" placeholder="Note to Claude (optional)"></textarea>
  <span class="vcx-summary" id="vcx-summary"></span>
  <span class="vcx-status" id="vcx-status" role="status"></span>
  <button type="button" id="vcx-comment" aria-pressed="false">Comment<kbd>C</kbd></button>
  <button type="button" id="vcx-draw" aria-pressed="false">Draw<kbd>D</kbd></button>
  <button type="button" class="vcx-send" id="vcx-send" disabled>Send to Claude</button>
</div>
<script>${inline(runtimeScript())}</script>
<script>${inline(adapter)}</script>
</body></html>`;
}

function surfaceHtml(): string {
  const view = readFileSync(join(HERE, "out", "a2ui-view.js"), "utf8");
  const css = readFileSync(join(HERE, "out", "a2ui-view.css"), "utf8");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light"><style>${css}</style></head><body><div id="root"></div><script>${inline(view)}</script></body></html>`;
}

export function createServer(): McpServer {
  const server = new McpServer({ name: "vc-spike", version: "0.0.1" });

  registerAppTool(
    server,
    "show_card",
    {
      title: "Show a vc card",
      description:
        "Show an HTML card screen (vc's screen markup: [data-choice] options, named fields, range sliders, .recommended with data-confidence) and, by default, wait until the user presses Send. Returns {status:\"sent\", file, result} with result = {choices, fields, ranks, sliders, comments, message, ...}.",
      inputSchema: z.object({
        html: z.string().max(200_000).describe("HTML fragment for the card, in vc's screen markup"),
        title: z.string().max(80).optional().describe("Short name for the card, e.g. \"debug-cart-total-hypotheses\""),
        wait: z.boolean().optional().describe("false: return at once; the user's Send reaches you as a chat message. Default true: wait for Send"),
      }),
      _meta: { ui: { resourceUri: CARD_URI, visibility: ["model", "app"] } },
    },
    async ({ html, title, wait }): Promise<CallToolResult> => {
      const file = title ?? "card";
      log("show_card", file, `${html.length} chars`, wait === false ? "no wait" : "wait");
      if (wait === false) return text({ status: "shown", file, note: "The card is in the user's chat. Their Send reaches you later as a message." });
      const key = fnv1a(html);
      const result = await new Promise<unknown>((resolve) => {
        const list = waiting.get(key) ?? [];
        list.push(resolve);
        waiting.set(key, list);
        setTimeout(() => resolve(null), WAIT_MS).unref();
      });
      if (result === null) return text({ status: "cancelled", file, reason: "no answer in time" });
      return text({ status: "sent", file, result });
    },
  );

  registerAppTool(
    server,
    "submit_card",
    {
      description: "The card's Send (app only).",
      inputSchema: z.object({ card: z.string().max(16), result: z.record(z.string(), z.unknown()) }),
      _meta: { ui: { resourceUri: CARD_URI, visibility: ["app"] } },
    },
    async ({ card, result }): Promise<CallToolResult> => {
      const checked = checkScreenResult(result);
      if (!checked.ok) {
        log("submit_card rejected:", checked.error);
        return { ...text({ ok: false, error: checked.error }), isError: true };
      }
      log("submit_card", JSON.stringify(checked.value));
      const list = waiting.get(card);
      const resolve = list?.shift();
      if (list && !list.length) waiting.delete(card);
      resolve?.(checked.value);
      return text({ ok: true, answered: Boolean(resolve) });
    },
  );

  registerAppTool(
    server,
    "show_surface_card",
    {
      title: "Show an A2UI card",
      description: `Show an A2UI v1.0 surface (catalog ${VC_CATALOG_ID}: the basic catalog plus Rank and Recommendation) as a card. A Button's action reaches you as a chat message with its context.`,
      inputSchema: z.object({ title: z.string().max(80).optional(), messages: z.array(z.record(z.string(), z.unknown())).max(50) }),
      _meta: { ui: { resourceUri: SURFACE_URI, visibility: ["model", "app"] } },
    },
    async ({ title, messages }): Promise<CallToolResult> => {
      // The same strict check vc's show_surface runs (src/server/surfaces/catalog.ts).
      const problems = checkMessages([], messages);
      if (problems.length) return { ...text({ status: "rejected", problems }), isError: true };
      log("show_surface_card", title ?? "", `${messages.length} messages`);
      return text({ status: "shown", title: title ?? "surface", note: "The surface is in the user's chat. A Button's action reaches you as a message." });
    },
  );

  const resource = (uri: string, html: () => string) =>
    registerAppResource(server, uri, uri, { mimeType: RESOURCE_MIME_TYPE, description: "vc card (spike)" }, async (): Promise<ReadResourceResult> => ({
      // No csp: the restrictive default (no network) is all a card needs, as under vc's own screen CSP.
      contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: html(), _meta: { ui: { prefersBorder: true } } }],
    }));
  resource(CARD_URI, cardHtml);
  resource(SURFACE_URI, surfaceHtml);
  return server;
}

async function main(): Promise<void> {
  const at = process.argv.indexOf("--http");
  if (at < 0) {
    await createServer().connect(new StdioServerTransport());
    log("stdio ready");
    return;
  }
  const port = Number(process.argv[at + 1] ?? 3001);
  const http = createHttpServer(async (req, res) => {
    // The reference host's page (another localhost port) calls this with CORS.
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Access-Control-Expose-Headers", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    if (!req.url?.startsWith("/mcp")) return void res.writeHead(404).end();
    // Stateless, as the ext-apps examples run: a server per request; waiting calls live at module level.
    const server = createServer();
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close().catch(() => {});
      void server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (e) {
      log("http error", e);
      if (!res.headersSent) res.writeHead(500).end();
    }
  });
  http.listen(port, "127.0.0.1", () => log(`http://127.0.0.1:${port}/mcp`));
}

void main();
