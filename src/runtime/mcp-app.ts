// The MCP App View for `vc mcp`'s cards (E2). A host (Claude desktop, VS Code, ...) renders the
// `ui://vc/card` resource in its sandboxed frame; this script speaks MCP Apps' JSON-RPC over postMessage
// to it (spec 2026-01-26, "Transport Layer": no SDK needed), puts the card's html from
// `ui/notifications/tool-input` into #vc-screen and installs vc's screen runtime on it. Send hands the
// same result vc's pane builds (`{...collected state, message}`) to the server's app-only `submit_card`;
// when no `show_card` call waits for it any more, the answer also goes to the chat with `ui/message`.
//
// The resource loads the runtime (runtime.js, unchanged) first, with its auto-start turned off: it
// exposes `window.__vcRuntime` (src/server/mcp/card-document.ts). Nothing here reaches the network.

import "./mcp-app.css";
import { cardHash } from "../shared/card-hash";

type Json = Record<string, unknown>;
type RuntimeMsg = { vc: "screen"; type: string; state?: Json; summary?: string; on?: boolean; [k: string]: unknown };
type Runtime = { handle: (m: Json) => void; setCommentMode: (on: boolean) => void; commentMode: () => boolean; setDrawMode: (on: boolean) => void; drawMode: () => boolean };
type VcRuntimeModule = { install: (doc: Document, post: (m: RuntimeMsg) => void) => Runtime };
type CardArgs = { html?: string; file?: string; wait?: boolean };

declare global {
  interface Window {
    __vcRuntime?: VcRuntimeModule;
    /** What the View saw, for the end-to-end test. */
    __vcMcp?: { log: unknown[]; result?: Json; hostContext?: Json; runtime?: Runtime };
  }
}

export const PROTOCOL_VERSION = "2026-01-26";

/** Builds the View in `doc` and starts the handshake with `doc`'s parent. */
export function startMcpApp(doc: Document): void {
  const win = doc.defaultView!;
  const seen: NonNullable<Window["__vcMcp"]> = (win.__vcMcp = { log: [] });

  // ---- JSON-RPC to the host -------------------------------------------------------------------
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
  /** The origin that answered `ui/initialize`; later messages must come from it too. */
  let hostOrigin: string | null = null;
  const handlers = new Map<string, (params: Json) => void>();

  // The View cannot know the host's origin before the first answer (a sandbox proxy may relay it), so
  // the first post goes to "*", as the spec's example does; later ones go to the origin that answered.
  const post = (msg: Json) => win.parent.postMessage({ jsonrpc: "2.0", ...msg }, hostOrigin ?? "*");
  const request = (method: string, params: Json): Promise<Json> => {
    const id = nextId++;
    seen.log.push({ out: method });
    post({ id, method, params });
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  };
  const notify = (method: string, params: Json = {}) => {
    seen.log.push({ out: method });
    post({ method, params });
  };

  win.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== win.parent) return;
    if (hostOrigin !== null && e.origin !== hostOrigin) return;
    const m = e.data as Json | null;
    if (!m || typeof m !== "object" || m.jsonrpc !== "2.0") return;
    if (typeof m.id === "number" && pending.has(m.id) && !("method" in m)) {
      const p = pending.get(m.id)!;
      pending.delete(m.id);
      hostOrigin ??= e.origin;
      if (m.error) p.reject(new Error(String((m.error as Json).message ?? "error")));
      else p.resolve((m.result as Json) ?? {});
      return;
    }
    if (typeof m.method !== "string") return;
    seen.log.push({ in: m.method });
    if (m.id !== undefined && (m.method === "ui/resource-teardown" || m.method === "ping")) return post({ id: m.id, result: {} });
    handlers.get(m.method)?.((m.params as Json) ?? {});
  });

  // ---- The card and its bar ---------------------------------------------------------------------
  let screen = doc.getElementById("vc-screen");
  if (!screen) {
    screen = doc.body.appendChild(doc.createElement("main"));
    screen.id = "vc-screen";
  }
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    e.className = className;
    e.textContent = text;
    return e;
  };
  const bar = el("div", "vcx-bar");
  bar.hidden = true;
  const note = el("textarea", "vcx-note");
  note.rows = 1;
  note.placeholder = "Note to Claude (optional)";
  const summary = el("span", "vcx-summary");
  const status = el("span", "vcx-status");
  status.setAttribute("role", "status");
  const button = (label: string, key?: string, cls = "") => {
    const b = el("button", cls, label);
    b.type = "button";
    if (key) b.append(el("kbd", "", key));
    return b;
  };
  const commentBtn = button("Comment", "C");
  const drawBtn = button("Draw", "D");
  const sendBtn = button("Send to Claude", undefined, "vcx-send");
  commentBtn.setAttribute("aria-pressed", "false");
  drawBtn.setAttribute("aria-pressed", "false");
  sendBtn.disabled = true;
  bar.append(note, summary, status, commentBtn, drawBtn, sendBtn);
  screen.after(bar);

  let runtime: Runtime | null = null;
  let args: CardArgs = {};
  const waiters: ((s: Json) => void)[] = [];
  const sync = () => {
    commentBtn.setAttribute("aria-pressed", String(runtime?.commentMode() ?? false));
    drawBtn.setAttribute("aria-pressed", String(runtime?.drawMode() ?? false));
  };
  const say = (text: string, error = false) => {
    status.textContent = text;
    status.classList.toggle("vcx-error", error);
  };

  const onRuntime = (m: RuntimeMsg) => {
    if (m.type === "state" || m.type === "collected") summary.textContent = m.summary ?? "";
    if (m.type === "collected") for (const w of waiters.splice(0)) w(m.state ?? {});
    if (m.type === "comment-mode" || m.type === "draw-mode") sync();
  };

  const show = (html: string) => {
    screen.innerHTML = html;
    const mod = win.__vcRuntime;
    if (!mod) return say("vc's screen runtime is missing from this card.", true);
    runtime = mod.install(doc, onRuntime);
    seen.runtime = runtime;
    bar.hidden = false;
    sendBtn.disabled = false;
  };

  const collect = () =>
    new Promise<Json>((resolve) => {
      waiters.push(resolve);
      runtime!.handle({ vc: "parent", type: "collect" });
    });

  const send = async () => {
    if (!runtime || !args.html) return;
    sendBtn.disabled = true;
    const { combined: _combined, ...picks } = await collect();
    // As vc's pane: result = {...collected, message}; the note under the card stands in for the composer.
    const result = { ...picks, message: note.value.trim() };
    seen.result = result;
    try {
      const r = await request("tools/call", { name: "submit_card", arguments: { file: args.file ?? "", card: cardHash(args.html), result } });
      const text = ((r.content as { text?: string }[] | undefined) ?? []).map((c) => c.text ?? "").join("\n");
      if (r.isError) throw new Error(text || "submit_card failed");
      const answered = (JSON.parse(text) as { answered?: boolean }).answered === true;
      // Nothing waits for it on the server (wait: false, or the host ended the call): the chat gets it.
      if (!answered) await request("ui/message", { role: "user", content: [{ type: "text", text: answerText(args.file ?? "card", result) }] });
      say("Sent to Claude.");
      doc.body.classList.add("vcx-sent");
    } catch (e) {
      say(`Not sent: ${(e as Error).message}`, true);
      sendBtn.disabled = false;
    }
  };

  // vc's runtime listens for clicks in the capture phase on the document and, in Draw or Edit mode,
  // swallows every one. vc's pane has Send outside the frame; here it is inside, so the window takes
  // the bar's clicks first.
  win.addEventListener(
    "click",
    (e) => {
      const b = (e.target as Element | null)?.closest?.("button");
      if (!b || !bar.contains(b)) return;
      e.stopPropagation();
      if (!runtime) return;
      if (b === sendBtn) void send();
      else if (b === commentBtn) runtime.setCommentMode(!runtime.commentMode());
      else if (b === drawBtn) runtime.setDrawMode(!runtime.drawMode());
      sync();
    },
    true,
  );

  handlers.set("ui/notifications/tool-input", (p) => {
    args = (p.arguments as CardArgs) ?? {};
    if (typeof args.html === "string" && !runtime) show(args.html);
  });
  handlers.set("ui/notifications/tool-result", (p) => seen.log.push({ toolResult: p }));
  handlers.set("ui/notifications/tool-cancelled", (p) => {
    // The host ended a waiting show_card (a timeout, Stop). The card stays usable; submit_card will
    // say no call waits, and Send goes to the chat.
    seen.log.push({ cancelled: p.reason });
    if (!doc.body.classList.contains("vcx-sent")) say("The call ended; Send goes to the chat.");
  });
  handlers.set("ui/notifications/host-context-changed", (p) => applyHostContext(doc, p));

  // Flexible height: report the card's size to the host (spec, "Container Dimensions").
  let lastH = 0;
  new ResizeObserver(() => {
    const h = Math.ceil(doc.documentElement.getBoundingClientRect().height);
    if (h !== lastH) notify("ui/notifications/size-changed", { width: Math.ceil(doc.documentElement.scrollWidth), height: (lastH = h) });
  }).observe(doc.documentElement);

  void request("ui/initialize", { protocolVersion: PROTOCOL_VERSION, appInfo: { name: "vc-card", version: "1" }, appCapabilities: { availableDisplayModes: ["inline"] } }).then(
    (init) => {
      seen.hostContext = (init.hostContext as Json) ?? {};
      applyHostContext(doc, seen.hostContext);
      notify("ui/notifications/initialized");
    },
    (e: Error) => say(`The host refused the card: ${e.message}`, true),
  );
}

/** The chat message an answer becomes when no show_card call waits for it. */
export function answerText(file: string, result: Json): string {
  return `My answer to the card ${file}:\n\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\``;
}

/** The card keeps vc's own look; E2 step 2 maps the host's theme. For now only the theme is noted. */
function applyHostContext(doc: Document, ctx: Json): void {
  if (ctx.theme === "dark" || ctx.theme === "light") doc.documentElement.dataset.hostTheme = ctx.theme;
}

if (typeof window !== "undefined" && window.parent !== window) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => startMcpApp(document));
  else startMcpApp(document);
}
