// E2 spike, S4 (not for merge as is): an A2UI surface inside an MCP App View. The host hands the
// surface's messages as tool input; @a2ui/react renders them with vc's catalog (the same
// src/web/surfaces/catalog.tsx and ChatMarkdown the in-vc pane uses). A Button's action goes to the
// chat with `ui/message`, in the words vc's own surface actions use (surfaceActionText).

import { MessageProcessor, type ActionPayload, type ProcessableMessage, type SurfaceModel } from "@a2ui/web_core";
import { A2uiSurface, MarkdownComponentContext } from "@a2ui/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ChatMarkdown } from "../../src/web/chat/ChatMarkdown";
import { vcCatalog } from "../../src/web/surfaces/catalog";
import "./a2ui-view.css";

type Json = Record<string, unknown>;
declare global {
  interface Window {
    __vcxSurface?: { log: unknown[]; actions: ActionPayload[]; messages: string[] };
  }
}
const debug = (window.__vcxSurface = { log: [] as unknown[], actions: [] as ActionPayload[], messages: [] as string[] });

let nextId = 1;
let hostOrigin: string | null = null;
const pending = new Map<number, (r: Json) => void>();
const post = (m: Json) => window.parent.postMessage({ jsonrpc: "2.0", ...m }, hostOrigin ?? "*");
const request = (method: string, params: Json) =>
  new Promise<Json>((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    post({ id, method, params });
  });

const Markdown = ({ markdown }: { markdown: string }) => <ChatMarkdown source={markdown} />;

let title = "surface";
const processor = new MessageProcessor([vcCatalog()], (a) => void onAction(a), { reportErrorsOnly: true, errorHandler: (e) => debug.log.push({ error: JSON.stringify(e, Object.getOwnPropertyNames(e as object)) }) });

async function onAction(a: ActionPayload): Promise<void> {
  debug.actions.push(a);
  const text = [`The user pressed "${a.name}" (component ${a.sourceComponentId}) on the surface "${title}" (${a.surfaceId}). Its context:`, "```json", JSON.stringify(a.context ?? {}, null, 2), "```"].join("\n");
  debug.messages.push(text);
  await request("ui/message", { role: "user", content: [{ type: "text", text }] });
  setSent?.(true);
}

let setSent: ((v: boolean) => void) | null = null;
let setSurfaceId: ((v: string | null) => void) | null = null;

function View() {
  const [surfaceId, sid] = useState<string | null>(null);
  const [sent, ss] = useState(false);
  setSurfaceId = sid;
  setSent = ss;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as SurfaceStore.surface: the renderer types its own catalog.
  const model = (surfaceId ? processor.getSurface(surfaceId) : undefined) as SurfaceModel<any> | undefined;
  if (!model) return <div className="sf-wait">Waiting for the surface…</div>;
  return (
    <div className="sf-body">
      <MarkdownComponentContext.Provider value={Markdown}>
        <A2uiSurface surface={model} />
      </MarkdownComponentContext.Provider>
      {sent && <div className="sf-sent" role="status">Sent to Claude.</div>}
    </div>
  );
}

window.addEventListener("message", (e: MessageEvent) => {
  if (e.source !== window.parent || (hostOrigin !== null && e.origin !== hostOrigin)) return;
  const m = e.data as Json | null;
  if (!m || m.jsonrpc !== "2.0") return;
  if (typeof m.id === "number" && pending.has(m.id) && !("method" in m)) {
    hostOrigin ??= e.origin;
    if (m.error) debug.log.push({ rpcError: m.error });
    pending.get(m.id)!((m.result as Json) ?? {});
    pending.delete(m.id);
    return;
  }
  if (m.method === "ui/resource-teardown" || m.method === "ping") return void post({ id: m.id, result: {} });
  if (m.method === "ui/notifications/tool-input") {
    const args = ((m.params as Json)?.arguments ?? {}) as { title?: string; messages?: ProcessableMessage[] };
    title = args.title ?? title;
    const messages = args.messages ?? [];
    processor.processMessages(messages);
    const created = messages.find((x) => "createSurface" in (x as object)) as { createSurface?: { surfaceId: string } } | undefined;
    setSurfaceId?.(created?.createSurface?.surfaceId ?? null);
  }
});

let lastH = 0;
new ResizeObserver(() => {
  const h = Math.ceil(document.documentElement.getBoundingClientRect().height);
  if (h !== lastH) post({ method: "ui/notifications/size-changed", params: { width: document.documentElement.scrollWidth, height: (lastH = h) } });
}).observe(document.documentElement);

createRoot(document.getElementById("root")!).render(<View />);
void request("ui/initialize", { protocolVersion: "2026-01-26", appInfo: { name: "vc-a2ui-card", version: "0.0.1-spike" }, appCapabilities: { availableDisplayModes: ["inline"] } }).then(() =>
  post({ method: "ui/notifications/initialized", params: {} }),
);
