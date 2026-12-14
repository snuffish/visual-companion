// The MCP App View for `vc mcp`'s cards (E2). A host (Claude desktop, VS Code, ...) renders the
// `ui://vc/card` resource in its sandboxed frame; this script speaks MCP Apps' JSON-RPC over postMessage
// to it (spec 2026-01-26, "Transport Layer": no SDK needed), puts the card's html from
// `ui/notifications/tool-input` into #vc-screen and installs vc's screen runtime on it. Send hands the
// same result vc's pane builds (`{...collected state, message}`) to the server's app-only `submit_card`,
// which logs it, then sends the answer to the chat with `ui/message`.
//
// The resource loads the runtime (runtime.js, unchanged) first, with its auto-start turned off: it
// exposes `window.__vcRuntime` (src/server/mcp/card-document.ts). Nothing here reaches the network.

import "./mcp-app.css";
import { cardHash } from "../shared/card-hash";
import type { FrameMsg, ScreenState } from "../shared/frame-protocol";
import { FrameSession, type DraftStore, type FrameTransport, type ScreenDraft } from "../shared/frame-session";
import { HOST_TOKENS } from "../shared/host-tokens";

export { HOST_TOKENS };

type Json = Record<string, unknown>;
type RuntimeMsg = { vc: "screen"; type: string; state?: Json; summary?: string; on?: boolean; [k: string]: unknown };
type Runtime = { handle: (m: Json) => void; setCommentMode: (on: boolean) => void; commentMode: () => boolean; setDrawMode: (on: boolean) => void; drawMode: () => boolean };
type VcRuntimeModule = { install: (doc: Document, post: (m: RuntimeMsg) => void) => Runtime };
type CardArgs = { html?: string; file?: string };

declare global {
  interface Window {
    __vcRuntime?: VcRuntimeModule;
    /** What the View saw, for the end-to-end test. */
    __vcMcp?: { log: unknown[]; result?: Json; hostContext?: Json; runtime?: Runtime; restored?: Json };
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
  // Shown only when the card offers it (the runtime's `accept` message): the same key as vc's pane.
  const acceptBtn = button("Accept recommended", ACCEPT_KEY_LABEL, "vcx-accept");
  acceptBtn.title = "Pick what Claude recommended and send it as is";
  acceptBtn.hidden = true;
  const sendBtn = button("Send to Claude", undefined, "vcx-send");
  // Shown only when an answer is logged but the host did not take it into the chat.
  const postBtn = button("Post to chat", undefined, "vcx-send");
  postBtn.title = "Put the answer into the chat as your message";
  postBtn.hidden = true;
  commentBtn.setAttribute("aria-pressed", "false");
  drawBtn.setAttribute("aria-pressed", "false");
  sendBtn.disabled = true;
  bar.append(note, summary, status, commentBtn, drawBtn, acceptBtn, sendBtn, postBtn);
  screen.after(bar);

  let runtime: Runtime | null = null;
  let args: CardArgs = {};
  /** The runtime's reports, as the frame session hears them: the card is its own frame, in this window. */
  let fromRuntime: ((m: FrameMsg) => void) | null = null;
  const transport: FrameTransport = {
    post: (m) => runtime?.handle(m as unknown as Json),
    listen: (handle) => {
      fromRuntime = handle;
      return () => (fromRuntime = null);
    },
  };
  /**
   * The host's theme: its style variables onto vc's frame tokens, its light or dark scheme, and the
   * runtime's dark view (`vc-theme-dark` on <html>, which screens may style; the result then says
   * `theme: "dark"`, as when the user turns Dark on in vc's pane).
   */
  let dark: boolean | null = null;
  const applyTheme = () => {
    const ctx = seen.hostContext ?? {};
    applyHostStyles(doc, ctx);
    const d = ctx.theme === "dark";
    if (runtime && d !== dark) {
      dark = d;
      // `host`: the theme is the host's, so the footer leaves "dark" out; the answer still says theme dark.
      runtime.handle({ vc: "parent", type: "view", width: null, dark: d, host: true });
    }
  };
  /** The bar's status: `ok` for an outcome, `error` for a failure, `note` for what the user should know but nothing failed. */
  const say = (text: string, tone: "ok" | "error" | "note" = "ok") => {
    status.textContent = text;
    status.classList.toggle("vcx-error", tone === "error");
    status.classList.toggle("vcx-info", tone === "note");
  };

  // ---- The draft: unsent work, kept by the server ----------------------------------------------
  // A host may rebuild the card's frame before Send (Claude desktop's Code tab does when the chat
  // re-renders), and the spec leaves state persistence out. So every change goes to the server's
  // app-only `save_draft`, and `card_status` hands it back to the rebuilt card.
  let draftTimer: number | undefined;
  let unsent: ScreenDraft | null = null;
  const flushDraft = () => {
    const draft = unsent;
    unsent = null;
    if (!draft || done() || !args.html) return;
    void request("tools/call", { name: "save_draft", arguments: { file: args.file ?? "", card: cardHash(args.html), draft } }).catch(() => {});
  };
  /** What the server kept for this card: answered by the first `card_status`, which the frame session waits for before saving anything. */
  let settle: (d: ScreenDraft | null) => void = () => {};
  const kept = new Promise<ScreenDraft | null>((resolve) => (settle = resolve));
  const settleDraft = (d: unknown) => {
    if (!done() && isJson(d) && isJson(d.state)) {
      seen.restored = d;
      return settle({ state: d.state as unknown as ScreenState, note: typeof d.note === "string" ? d.note : "" });
    }
    settle(null);
  };
  const drafts: DraftStore = {
    load: () => kept,
    save: (d) => {
      unsent = d;
      win.clearTimeout(draftTimer);
      draftTimer = win.setTimeout(flushDraft, DRAFT_DELAY_MS);
    },
  };
  // The one frame session of the card: the same rules as vc's pane, over this window's runtime and the server's drafts.
  const session = new FrameSession({ transport, drafts: () => drafts });
  session.start((m) => {
    // Keys the runtime does not use itself; Shift+R is Accept recommended, as in vc's pane.
    if (m.type === "key" && m.shift === true && !m.alt && (m.key === "R" || m.key === "r") && !acceptBtn.hidden && !acceptBtn.disabled) void send(true);
  });
  session.subscribe(() => {
    const s = session.snapshot();
    commentBtn.setAttribute("aria-pressed", String(s.commentMode));
    drawBtn.setAttribute("aria-pressed", String(s.drawMode));
    if (done()) return;
    summary.textContent = s.summary;
    acceptBtn.hidden = !s.acceptable;
    if (note.value !== s.note) note.value = s.note;
  });
  note.addEventListener("input", () => session.setNote(note.value));

  const onRuntime = (m: RuntimeMsg) => fromRuntime?.(m as unknown as FrameMsg);

  const show = (html: string) => {
    // Handlers and scripts in the card's html do not run: the shell's CSP allows its own two scripts only (card-document.ts).
    screen.innerHTML = html;
    const mod = win.__vcRuntime;
    if (!mod) return say("vc's screen runtime is missing from this card.", "error");
    runtime = mod.install(doc, onRuntime);
    seen.runtime = runtime;
    // The runtime pins its comment list to the frame's top right. A host sizes the frame to the whole
    // card, so that is the card's top, often out of view: the list goes in the page, above the bar.
    const list = doc.querySelector(".vc-comments");
    if (list) bar.before(list);
    applyTheme();
    bar.hidden = false;
    sendBtn.disabled = false;
    void watchVc();
  };

  const done = () => doc.body.classList.contains("vcx-sent");
  /** Answered (here or in vc): the bar keeps only the outcome; nothing more can be sent. */
  const finish = (text: string, elsewhere = false) => {
    say(text);
    doc.body.classList.add("vcx-sent");
    for (const b of [sendBtn, acceptBtn, commentBtn, drawBtn]) {
      b.disabled = true;
      b.hidden = true;
    }
    note.hidden = true;
    // The picks were made in vc, not on this card: its own summary would say "Nothing picked yet".
    if (elsewhere) summary.textContent = "";
    runtime?.setCommentMode(false);
    runtime?.setDrawMode(false);
  };

  /**
   * When vc runs for the project, `vc mcp` puts a copy of the card in vc's inbox (E2.4). The server
   * cannot tell the card here when the user answers there, so the card asks: every few seconds while
   * vc holds the copy, and not at all once the server says it holds none.
   */
  const watchVc = async () => {
    let first = true;
    while (!done() && args.html) {
      let s: { answered?: string | null; inVc?: boolean; deliver?: boolean; result?: Json; draft?: unknown };
      let r: Json;
      try {
        r = await request("tools/call", { name: "card_status", arguments: { file: args.file ?? "", card: cardHash(args.html) } });
      } catch (e) {
        // The host itself refused the call, so the server never saw it. Say so before the user fills the card in.
        if (first) say(`This host does not pass the card's calls to vc (${(e as Error).message}). Send still posts your answer to the chat, but vc will not log it.`, "note");
        return settleDraft(null);
      }
      if (r.isError) return settleDraft(null);
      try {
        s = JSON.parse(((r.content as { text?: string }[] | undefined) ?? [])[0]?.text ?? "{}");
      } catch {
        return settleDraft(null);
      }
      if (first) {
        first = false;
        settleDraft(s.draft);
      }
      if (s.answered === "vc") {
        if (!done()) finish("Answered in vc.", true);
        if (!s.result) return;
        // The server hands vc's answer out once: the first card to ask posts it, as from Send here.
        if (s.deliver) {
          // Claude desktop's Code tab accepts a post no click started and drops it (real-session Check 9),
          // so the card cannot tell it failed: Post to chat stays, and a click there does reach the chat.
          if (await postToChat(s.result, POSTED, "Answered in vc, but not posted to the chat")) {
            say("Answered in vc. If the answer isn't in the chat, post it from here.");
            offerPost(s.result, POSTED);
          }
        } else {
          // Another copy of this card took it. If its post did not reach the chat, this one can.
          say("Answered in vc. Another copy of this card had the answer to post; if it isn't in the chat, post it from here.");
          offerPost(s.result, POSTED);
        }
        return;
      }
      if (s.answered || !s.inVc) return;
      await new Promise((r) => win.setTimeout(r, VC_POLL_MS));
    }
  };

  const send = async (accept = false) => {
    if (!runtime || !args.html) return;
    win.clearTimeout(draftTimer);
    unsent = null;
    sendBtn.disabled = true;
    acceptBtn.disabled = true;
    // The card's state: as it is, or (`accept`) with the recommendation picked, marked `acceptedDefault`.
    const got = accept ? await session.accept() : await session.collect();
    if (!got) {
      sendBtn.disabled = false;
      acceptBtn.disabled = false;
      return;
    }
    const { combined: _combined, ...picks } = got;
    // As vc's pane: result = {...collected, message}; the note under the card stands in for the composer.
    const result = { ...picks, message: note.value.trim() };
    seen.result = result;
    let r: Json;
    try {
      r = await request("tools/call", { name: "submit_card", arguments: { file: args.file ?? "", card: cardHash(args.html), result } });
    } catch {
      // The host refused the call before it reached the server (Claude desktop's Code tab does this for
      // a server from the project's .mcp.json). Nothing was logged, and the answer can still go to the chat.
      finish("Sending…");
      await postToChat(result, "Sent to Claude. Not logged in vc.", "Not logged in vc, and not posted to the chat");
      return;
    }
    if (r.isError) {
      // The server's own refusal (answered already, a malformed answer): posting it would duplicate or mislead.
      const text = ((r.content as { text?: string }[] | undefined) ?? []).map((c) => c.text ?? "").join("\n") || "submit_card failed";
      // Answered in vc a moment before: take that answer instead.
      if (/answered in vc/.test(text)) return void watchVc();
      say(`Not sent: ${text}`, "error");
      sendBtn.disabled = false;
      acceptBtn.disabled = false;
      return;
    }
    // Logged, so the card cannot be sent again; only the post to the chat may still fail.
    finish("Sending…");
    await postToChat(result, "Sent to Claude.", "Saved, but not posted to the chat");
  };

  /** How long the host may take to accept a `ui/message` before the card offers Post to chat. */
  const POST_TIMEOUT_MS = 10_000;
  /** What an answer from vc says once Post to chat took it. */
  const POSTED = "Answered in vc; posted to the chat.";
  let toPost: { result: Json; done: string } | null = null;
  /** The answer as the user's chat message. On a refusal or no reply, says why and offers Post to chat. */
  const postToChat = async (result: Json, done: string, failed: string): Promise<boolean> => {
    postBtn.disabled = true;
    try {
      await Promise.race([
        request("ui/message", { role: "user", content: [{ type: "text", text: answerText(args.file ?? "card", result) }] }),
        new Promise((_, reject) => win.setTimeout(() => reject(new Error("the host did not answer")), POST_TIMEOUT_MS)),
      ]);
    } catch (e) {
      say(`${failed}: ${(e as Error).message}.`, "error");
      offerPost(result, done);
      return false;
    }
    toPost = null;
    postBtn.hidden = true;
    say(done);
    return true;
  };
  const offerPost = (result: Json, done: string) => {
    toPost = { result, done };
    postBtn.hidden = false;
    postBtn.disabled = false;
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
      if (b === postBtn) {
        if (toPost) void postToChat(toPost.result, toPost.done, "Not posted to the chat");
        return;
      }
      if (b === sendBtn) void send();
      else if (b === acceptBtn) void send(true);
      else if (b === commentBtn) session.toggleMode("comment");
      else if (b === drawBtn) session.toggleMode("draw");
    },
    true,
  );

  handlers.set("ui/notifications/tool-input", (p) => {
    args = (p.arguments as CardArgs) ?? {};
    if (typeof args.html === "string" && !runtime) show(args.html);
  });
  handlers.set("ui/notifications/tool-result", (p) => seen.log.push({ toolResult: p }));
  // show_card returns at once, so a cancel can only come before the card has its html: noted, nothing to change.
  handlers.set("ui/notifications/tool-cancelled", (p) => seen.log.push({ cancelled: p.reason }));
  // Partial updates (spec): merge, then apply what changed.
  handlers.set("ui/notifications/host-context-changed", (p) => {
    seen.hostContext = { ...(seen.hostContext ?? {}), ...p };
    applyTheme();
  });

  // Flexible height: report the card's size to the host (spec, "Container Dimensions").
  let lastH = 0;
  new ResizeObserver(() => {
    const h = Math.ceil(doc.documentElement.getBoundingClientRect().height);
    if (h !== lastH) notify("ui/notifications/size-changed", { width: Math.ceil(doc.documentElement.scrollWidth), height: (lastH = h) });
  }).observe(doc.documentElement);

  void request("ui/initialize", { protocolVersion: PROTOCOL_VERSION, appInfo: { name: "vc-card", version: "1" }, appCapabilities: { availableDisplayModes: ["inline"] } }).then(
    (init) => {
      seen.hostContext = (init.hostContext as Json) ?? {};
      applyTheme();
      notify("ui/notifications/initialized");
    },
    (e: Error) => say(`The host refused the card: ${e.message}`, "error"),
  );
}

/** The chat message an answer becomes. */
export function answerText(file: string, result: Json): string {
  return `My answer to the card ${file}:\n\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\``;
}

/** How often a card asks whether its copy in vc's inbox was answered. */
export const VC_POLL_MS = 2500;

/** How long a card waits after the last change before it saves its draft. */
export const DRAFT_DELAY_MS = 400;

const isJson = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** The key for Accept recommended, as `ACCEPT_KEY` in vc's pane (src/web/chrome/pane-keys.ts). */
export const ACCEPT_KEY = "Shift+R";
/** Its key chip, packed with symbols as vc's chips draw it (`useKeyLabel` in src/web/chrome/Hotkeys.tsx): ⇧R on every platform. */
export const ACCEPT_KEY_LABEL = "⇧R";

/** One CSS value: no declarations or blocks smuggled into the card's style. */
const CSS_VALUE = /^[^;{}<>]{1,300}$/;

/**
 * The host's scheme and style variables on the card's <html>. vc's own dark tokens (mcp-app.css) apply
 * under `data-host-theme="dark"`; a host's variables, set inline, win over both palettes. `--font-sans`
 * becomes the card's font. Variables a host leaves out keep vc's values.
 */
export function applyHostStyles(doc: Document, ctx: Json): void {
  const root = doc.documentElement;
  if (ctx.theme === "dark" || ctx.theme === "light") {
    root.dataset.hostTheme = ctx.theme;
    root.style.colorScheme = ctx.theme;
  }
  const vars = (ctx.styles as { variables?: Record<string, unknown> } | undefined)?.variables;
  if (!vars || typeof vars !== "object") return;
  for (const [name, value] of Object.entries(vars)) {
    if (typeof value !== "string" || !CSS_VALUE.test(value)) continue;
    const token = HOST_TOKENS[name];
    if (token) root.style.setProperty(token, value);
    else if (name === "--font-sans") root.style.setProperty("--vcx-font", value);
  }
}

if (typeof window !== "undefined" && window.parent !== window) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => startMcpApp(document));
  else startMcpApp(document);
}
