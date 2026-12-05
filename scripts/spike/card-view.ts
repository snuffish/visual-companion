// E2 spike (not for merge as is): the adapter that runs vc's screen runtime as an MCP App View.
//
// The host renders the `ui://vc/card` resource in a sandboxed frame. This adapter speaks MCP Apps'
// JSON-RPC over postMessage to the host (spec 2026-01-26, "Transport Layer": no SDK needed), puts
// the screen HTML from `ui/notifications/tool-input` into #vc-screen, installs vc's runtime
// (dist/runtime/runtime.js, unchanged) on it, and on Send hands the same result vc's pane builds
// (`{...collected state, message}`) to the server's app-only `submit_card` tool. A card shown with
// `wait: false` also goes to the chat with `ui/message`, as vc's own wait: false screens do.

import { fnv1a } from "./hash";

type Json = Record<string, unknown>;
type RuntimeMsg = { vc: "screen"; type: string; state?: Json; summary?: string; on?: boolean; [k: string]: unknown };
type Runtime = { handle: (m: Json) => void; setCommentMode: (on: boolean) => void; commentMode: () => boolean; setDrawMode: (on: boolean) => void; drawMode: () => boolean };
type VcRuntimeModule = { install: (doc: Document, post: (m: RuntimeMsg) => void) => Runtime };

declare global {
  interface Window {
    __vcRuntime?: VcRuntimeModule;
    /** For the spike's Playwright script only: what the adapter saw. */
    __vcx?: { log: unknown[]; result?: Json; hostContext?: Json; runtime?: Runtime };
  }
}

const PROTOCOL_VERSION = "2026-01-26";
const debug: NonNullable<Window["__vcx"]> = (window.__vcx = { log: [] });

// ---- JSON-RPC to the host over postMessage ----------------------------------------------------
let nextId = 1;
const pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
/** The origin the host answered `ui/initialize` from; later messages must come from it too. */
let hostOrigin: string | null = null;
const handlers = new Map<string, (params: Json) => void>();

function post(msg: Json): void {
  // The View does not know the host's origin before the first answer (a sandbox proxy relays it), so
  // the first post goes to "*", as the spec's own example does; later ones go to the origin that answered.
  window.parent.postMessage({ jsonrpc: "2.0", ...msg }, hostOrigin ?? "*");
}
function request(method: string, params: Json): Promise<Json> {
  const id = nextId++;
  debug.log.push({ out: method });
  post({ id, method, params });
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
function notify(method: string, params: Json = {}): void {
  debug.log.push({ out: method });
  post({ method, params });
}

window.addEventListener("message", (e: MessageEvent) => {
  if (e.source !== window.parent) return;
  if (hostOrigin !== null && e.origin !== hostOrigin) return;
  const m = e.data as Json | null;
  if (!m || typeof m !== "object" || m.jsonrpc !== "2.0") return;
  if (typeof m.id === "number" && pending.has(m.id) && !("method" in m)) {
    const p = pending.get(m.id)!;
    pending.delete(m.id);
    if (hostOrigin === null) hostOrigin = e.origin;
    if (m.error) p.reject(new Error(String((m.error as Json).message ?? "error")));
    else p.resolve((m.result as Json) ?? {});
    return;
  }
  if (typeof m.method === "string") {
    debug.log.push({ in: m.method });
    if (m.method === "ui/resource-teardown" && m.id !== undefined) return post({ id: m.id, result: {} });
    if (m.method === "ping" && m.id !== undefined) return post({ id: m.id, result: {} });
    handlers.get(m.method)?.((m.params as Json) ?? {});
  }
});

// ---- Host context: the card keeps vc's own look. The host's theme variables (hostContext.styles) are
// not mapped onto vc's tokens in the spike; that, and a dark frame, are E2 work.
function applyHostContext(ctx: Json): void {
  if (ctx.theme === "dark" || ctx.theme === "light") document.documentElement.dataset.hostTheme = ctx.theme;
}

// ---- The card -----------------------------------------------------------------------------------
const screen = document.getElementById("vc-screen")!;
const bar = document.getElementById("vcx-bar")!;
const summaryEl = document.getElementById("vcx-summary")!;
const noteEl = document.getElementById("vcx-note") as HTMLTextAreaElement;
const sendBtn = document.getElementById("vcx-send") as HTMLButtonElement;
const commentBtn = document.getElementById("vcx-comment") as HTMLButtonElement;
const drawBtn = document.getElementById("vcx-draw") as HTMLButtonElement;
const statusEl = document.getElementById("vcx-status")!;

let runtime: Runtime | null = null;
let args: { html?: string; title?: string; wait?: boolean } = {};
let waiters: ((s: Json) => void)[] = [];

function onRuntime(m: RuntimeMsg): void {
  if (m.type === "state" || m.type === "collected") summaryEl.textContent = m.summary ?? "";
  if (m.type === "collected") for (const w of waiters.splice(0)) w(m.state ?? {});
  if (m.type === "comment-mode") commentBtn.setAttribute("aria-pressed", String(Boolean(m.on)));
  if (m.type === "draw-mode") drawBtn.setAttribute("aria-pressed", String(Boolean(m.on)));
}

function show(html: string): void {
  screen.innerHTML = html;
  const mod = window.__vcRuntime;
  if (!mod) throw new Error("vc runtime missing");
  runtime = mod.install(document, onRuntime);
  debug.runtime = runtime;
  bar.hidden = false;
  sendBtn.disabled = false;
}

function collect(): Promise<Json> {
  return new Promise((resolve) => {
    waiters.push(resolve);
    runtime!.handle({ vc: "parent", type: "collect" });
  });
}

async function send(): Promise<void> {
  if (!runtime || !args.html) return;
  sendBtn.disabled = true;
  const { combined: _combined, ...picks } = await collect();
  // vc's pane: result = {...collected, message}; the note under the card stands in for the composer.
  const result = { ...picks, message: noteEl.value.trim() };
  debug.result = result;
  try {
    const r = await request("tools/call", { name: "submit_card", arguments: { card: fnv1a(args.html), result } });
    const text = ((r.content as { text?: string }[] | undefined) ?? []).map((c) => c.text ?? "").join("\n");
    if (r.isError) throw new Error(text || "submit_card failed");
    if (args.wait === false) {
      // Nothing waits on the server: the answer goes to the chat as the user's message.
      await request("ui/message", { role: "user", content: [{ type: "text", text: `Answer to the card "${args.title ?? "card"}":\n\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\`` }] });
    }
    statusEl.textContent = "Sent to Claude.";
    document.body.classList.add("vcx-sent");
  } catch (e) {
    statusEl.textContent = `Not sent: ${(e as Error).message}`;
    sendBtn.disabled = false;
  }
}

// The bar lives inside the frame here (vc's pane has it outside). The runtime listens for clicks in the
// capture phase on the document and, in draw or edit mode, swallows every one; the bar's clicks are
// taken first, at the window.
window.addEventListener(
  "click",
  (e) => {
    const b = (e.target as Element | null)?.closest?.("button");
    if (!b || !bar.contains(b)) return;
    e.stopPropagation();
    if (!runtime) return;
    if (b === sendBtn) void send();
    else if (b === commentBtn) {
      runtime.setCommentMode(!runtime.commentMode());
      sync();
    } else if (b === drawBtn) {
      runtime.setDrawMode(!runtime.drawMode());
      sync();
    }
  },
  true,
);
function sync(): void {
  commentBtn.setAttribute("aria-pressed", String(runtime?.commentMode() ?? false));
  drawBtn.setAttribute("aria-pressed", String(runtime?.drawMode() ?? false));
}

handlers.set("ui/notifications/tool-input", (p) => {
  args = (p.arguments as typeof args) ?? {};
  if (typeof args.html === "string" && !runtime) show(args.html);
});
handlers.set("ui/notifications/tool-result", (p) => debug.log.push({ toolResult: p }));
handlers.set("ui/notifications/tool-cancelled", (p) => {
  // The host gave up on the waiting show_card (the reference host's client times a call out at 60 s).
  // The card stays usable: its Send now goes to the chat, as a wait: false card's does.
  debug.log.push({ cancelled: p.reason });
  args.wait = false;
  statusEl.textContent = "The call ended; Send goes to the chat.";
});
handlers.set("ui/notifications/host-context-changed", applyHostContext);

// Report our size to the host (flexible height: the spec's "View Behavior" for containerDimensions).
let lastH = 0;
new ResizeObserver(() => {
  const h = Math.ceil(document.documentElement.getBoundingClientRect().height);
  if (h !== lastH) notify("ui/notifications/size-changed", { width: Math.ceil(document.documentElement.scrollWidth), height: (lastH = h) });
}).observe(document.documentElement);

void (async () => {
  const init = await request("ui/initialize", {
    protocolVersion: PROTOCOL_VERSION,
    appInfo: { name: "vc-card", version: "0.0.1-spike" },
    appCapabilities: { availableDisplayModes: ["inline"] },
  });
  debug.hostContext = (init.hostContext as Json) ?? {};
  applyHostContext(debug.hostContext);
  notify("ui/notifications/initialized");
})();
