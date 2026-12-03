import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { checkMessage } from "./caps.js";
import { realClock, type Clock } from "./lifecycle.js";
import { CardBroker, SHOW_SCREEN_TOOL, approvalDetail } from "./permissions.js";
import type { AuthState, ChatEntry, ClientMsg, Handover, ServerMsg, SessionContext } from "./protocol.js";
import { ScreenBroker } from "./show-screen.js";
import type { SessionFiles } from "./session-files.js";

export type Client = { send: (msg: ServerMsg) => void };
export type AgentLike = { send: (text: string) => void; interrupt: () => Promise<void>; close: () => void; sessionId: string | null };

export const DISCONNECT_GRACE_MS = 30_000;
const CHAT_LIMIT = 500;

/** POSIX single-quote for the hand-over command. */
export function shellQuote(s: string): string {
  return /^[A-Za-z0-9_\/.,:@%+=-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Claude Code's wording when the server rejects CLAUDE_CODE_OAUTH_TOKEN (seen 2026-12-03, and spike P1 for a bogus token). */
export const TOKEN_REJECTED = /Not logged in|OAuth access token is invalid|OAuth token has (been revoked|expired)/i;
export const TOKEN_REJECTED_NOTICE =
  "Claude rejected the token in ~/.claude/settings.api-key.json. Run `claude setup-token`, save the new token there, then restart vc.";

/** The error text of a failed result: `result` on an is_error success, else the joined `errors`. */
export function resultErrorText(msg: Extract<SDKMessage, { type: "result" }>): string {
  if ("result" in msg && typeof msg.result === "string") return msg.result.trim();
  if ("errors" in msg && Array.isArray(msg.errors)) return msg.errors.map((e) => String(e).trim()).filter(Boolean).join("; ");
  return "";
}

export type HubOptions = {
  files: SessionFiles;
  context: SessionContext;
  screenUrl: (id: string) => string;
  onClientsChanged?: (n: number) => void;
  onBusyChanged?: (busy: boolean) => void;
  onHandover?: (h: Handover) => void;
  graceMs?: number;
  clock?: Clock;
};

/**
 * The app session: browser tabs, chat log, cards, the current screen and the agent.
 * Every tab sees the same state; the first answer to a card wins.
 */
export class Hub {
  readonly cards: CardBroker;
  readonly screens: ScreenBroker;
  private clients = new Set<Client>();
  private chat: ChatEntry[] = [];
  private auth: AuthState = "starting";
  private busy = false;
  private handover: Handover | null = null;
  private stopped = false;
  private agent: AgentLike | null = null;
  private grace: unknown = null;
  private clock: Clock;

  constructor(private opts: HubOptions) {
    this.clock = opts.clock ?? realClock;
    this.cards = new CardBroker({
      onCard: (card) => this.broadcast({ type: "card", card }),
      onClosed: (id) => this.broadcast({ type: "card-closed", id }),
    });
    this.screens = new ScreenBroker(opts.files, {
      onScreen: (screen) => this.broadcast({ type: "screen", screen }),
      onClosed: (id, status) => this.broadcast({ type: "screen-closed", id, status }),
    }, opts.screenUrl);
  }

  get context(): SessionContext {
    return this.opts.context;
  }

  get clientCount(): number {
    return this.clients.size;
  }

  broadcast(msg: ServerMsg): void {
    for (const c of this.clients) {
      try {
        c.send(msg);
      } catch {
        this.clients.delete(c);
      }
    }
  }

  /** A tab connected: cancel the grace timer and replay everything still pending. */
  connect(client: Client): void {
    this.clients.add(client);
    if (this.grace !== null) {
      this.clock.clearTimeout(this.grace);
      this.grace = null;
    }
    client.send({
      type: "hello",
      context: this.opts.context,
      auth: this.auth,
      chat: this.chat,
      cards: this.cards.cards(),
      screen: this.screens.current(),
      busy: this.busy,
      handover: this.handover,
      stopped: this.stopped,
    });
    this.opts.onClientsChanged?.(this.clients.size);
  }

  /** Last tab gone: after the grace period, deny approvals and cancel the screen. */
  disconnect(client: Client): void {
    if (!this.clients.delete(client)) return;
    this.opts.onClientsChanged?.(this.clients.size);
    if (this.clients.size > 0 || this.grace !== null) return;
    this.grace = this.clock.setTimeout(() => {
      this.grace = null;
      if (this.clients.size > 0) return;
      this.cards.cancelAll("The browser tab was closed before the user answered.");
      this.screens.cancel();
    }, this.opts.graceMs ?? DISCONNECT_GRACE_MS);
  }

  attachAgent(agent: AgentLike): void {
    this.agent = agent;
  }

  setAuth(auth: AuthState): void {
    this.auth = auth;
    this.broadcast({ type: "auth", auth });
  }

  setContext(patch: Partial<SessionContext>): void {
    Object.assign(this.opts.context, patch);
    this.broadcast({ type: "context", context: this.opts.context });
  }

  setBusy(busy: boolean): void {
    if (this.busy === busy) return;
    this.busy = busy;
    this.opts.onBusyChanged?.(busy);
    this.broadcast({ type: "busy", busy });
  }

  addChat(entry: ChatEntry): void {
    this.chat.push(entry);
    if (this.chat.length > CHAT_LIMIT) this.chat.splice(0, this.chat.length - CHAT_LIMIT);
    this.broadcast({ type: "chat", entry });
  }

  notice(text: string): void {
    this.addChat({ kind: "notice", text });
  }

  /** SDK messages become chat bubbles and tool lines. */
  onAgentMessage(msg: SDKMessage): void {
    if (msg.type === "assistant") {
      for (const block of msg.message.content) {
        if (block.type === "text" && block.text.trim()) this.addChat({ kind: "assistant", text: block.text });
        if (block.type === "tool_use") {
          const input = (block.input ?? {}) as Record<string, unknown>;
          if (block.name === "AskUserQuestion") continue;
          if (block.name === SHOW_SCREEN_TOOL) {
            this.addChat({ kind: "tool", text: `▸ show_screen · ${String(input.file ?? "")} · waiting for Send` });
          } else {
            const detail = approvalDetail(block.name, input);
            this.addChat({ kind: "tool", text: `▸ ${block.name} · ${detail.length > 120 ? detail.slice(0, 120) + "…" : detail}` });
          }
        }
      }
    } else if (msg.type === "result" && msg.is_error) {
      const text = resultErrorText(msg);
      if (TOKEN_REJECTED.test(text)) {
        // accountInfo() only reports which credential is configured; the server's verdict arrives here.
        this.setAuth("failed");
        this.notice(TOKEN_REJECTED_NOTICE);
      } else if (msg.subtype === "error_during_execution") this.notice("Stopped.");
      else this.notice(text ? `The turn ended with an error: ${text}` : `The turn ended with an error (${msg.subtype}).`);
    }
  }

  handle(client: Client, raw: unknown): void {
    const msg = raw as ClientMsg;
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;
    if (this.stopped || this.handover) return client.send({ type: "error", message: "This session has stopped." });
    switch (msg.type) {
      case "send": {
        const checked = checkMessage(msg.text);
        if (!checked.ok) return client.send({ type: "error", message: checked.error });
        if (!this.agent) return client.send({ type: "error", message: "Answer the card about this folder's settings first." });
        this.addChat({ kind: "user", text: checked.value });
        this.setBusy(true);
        this.agent.send(checked.value);
        return;
      }
      case "answer": {
        if (typeof msg.id !== "string") return;
        const known = this.cards.has(msg.id);
        if (!this.cards.answer(msg.id, msg.answer) && known && this.cards.has(msg.id)) {
          client.send({ type: "error", message: "That answer is incomplete." });
        }
        return;
      }
      case "screen-submit": {
        if (typeof msg.id !== "string") return;
        const r = this.screens.submit(msg.id, msg.result);
        if (!r.ok && this.screens.current()?.id === msg.id) client.send({ type: "error", message: r.error });
        return;
      }
      case "screen-event":
        if (typeof msg.id === "string") this.screens.event(msg.id, msg.event);
        return;
      case "back-to-cli":
        void this.backToCli();
        return;
    }
  }

  /** Deny and cancel what is pending, interrupt the turn, then hand over to the terminal. */
  async backToCli(): Promise<Handover> {
    if (this.handover) return this.handover;
    const denied = this.cards.cancelAll("The user went back to the terminal before answering.");
    const cancelled = this.screens.cancel();
    if (this.agent) await this.agent.interrupt();
    this.agent?.close();
    const { cwd, forkOf } = this.opts.context;
    const sessionId = this.agent?.sessionId ?? forkOf ?? "";
    const command = sessionId ? `cd ${shellQuote(cwd)} && claude --resume ${sessionId}` : `cd ${shellQuote(cwd)} && claude`;
    const handover: Handover = {
      command,
      cwd,
      sessionId,
      resultPath: this.opts.files.resultPath,
      originalId: sessionId && sessionId !== forkOf ? forkOf : null,
    };
    this.handover = handover;
    this.stopped = true;
    this.setBusy(false);
    this.broadcast({ type: "handover", handover });
    if (denied || cancelled) this.opts.files.appendEvent({ type: "back-to-cli", denied, cancelled, timestamp: Date.now() });
    this.opts.onHandover?.(handover);
    return handover;
  }

  /** Server is going down: tabs show Stopped. */
  stop(): void {
    if (this.stopped && !this.handover) return;
    this.stopped = true;
    this.cards.cancelAll("The app stopped.");
    this.screens.cancel();
    this.broadcast({ type: "server-stopped" });
  }
}
