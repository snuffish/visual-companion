import type { UIMessage } from "@tanstack/ai";
import { appResumeUrl, type BackTo, type ClientMsg, type Handback, type Handover, type SessionContext } from "../../shared/protocol.js";
import { shellQuote } from "../util/shell-quote.js";
import type { ScreenBroker } from "../screens/show-screen.js";
import { promptText, SESSION_ID } from "./history.js";
import { replyError, type HubCore } from "./hub-core.js";
import type { Client } from "./hub-types.js";

/** Messages that still work after the agent stopped: they are how the user moves on. */
export const HISTORY_TYPES = new Set(["list-sessions", "preview-session", "search-sessions", "switch-session", "new-session", "resume-session"]);
/** The Decisions tab's messages: read-only, answered while stopped too. */
export const RECORD_TYPES = new Set(["list-records", "open-record"]);

/**
 * Back to where vc was started: the command that resumes the session in a terminal (or starts Claude
 * Code in the folder), and the link that opens it in the Claude desktop app. `openedApp` is set by the hub.
 */
export function handoverFor(
  context: SessionContext,
  agentSession: string | null,
  resultPath: string,
  opts: HandoverOptions = {},
): Handover {
  const { cwd, forkOf } = context;
  const backTo = opts.backTo ?? "original";
  const own = agentSession ?? (forkOf ? null : context.sessionId);
  const origin = backTo === "original" ? (context.origin ?? null) : null;
  // To the original: vc's copy stays as it is; with no turn yet there is no copy to mention.
  const sessionId = origin ?? own ?? forkOf ?? "";
  const copyId = origin && own && own !== origin ? own : null;
  const command = sessionId ? `cd ${shellQuote(cwd)} && claude --resume ${sessionId}` : `cd ${shellQuote(cwd)} && claude`;
  const appUrl = origin && opts.originAppUrl ? opts.originAppUrl : sessionId ? appResumeUrl(sessionId) : null;
  return {
    command,
    cwd,
    sessionId,
    resultPath,
    toOriginal: origin !== null,
    originalId: !origin && sessionId && forkOf && sessionId !== forkOf ? forkOf : null,
    copyId,
    handback: copyId ? (opts.handback ?? null) : null,
    returnTo: context.returnTo ?? "cli",
    appUrl,
    openedApp: false,
  };
}

export type HandoverOptions = {
  /** Default "original". */
  backTo?: BackTo;
  /** The desktop link that opens the original session where it already is (appContinueUrl); else appResumeUrl. */
  originAppUrl?: string | null;
  /** The note written for the original session; kept only when there is a copy. */
  handback?: Handback | null;
};

/** History, Resume, fork, new session and rewind, and which session this run's files belong to. */
export class SessionSwitcher {
  private resuming = false;
  /** The session this run continues, until the new one's id is known and the link is logged. */
  private continuing: string | null = null;

  constructor(
    private hub: HubCore,
    private screens: ScreenBroker,
  ) {}

  /** A switch to another session: nothing is continued any more. */
  clear(): void {
    this.continuing = null;
  }

  /**
   * This run goes on from `from` (a fork, Resume, --continue): once the agent reports its own
   * session id, a `continues` line links the two, so a later fork of this session finds `from`'s
   * contracts and decisions too. Nothing is written for an in-place resume (the same id).
   */
  continueFrom(from: string): void {
    this.continuing = from;
    this.useSession(this.hub.opts.context.sessionId);
  }

  useSession(id: string | null): void {
    const { files } = this.hub.opts;
    files.session = id;
    this.screens.setSession(id);
    const from = this.continuing;
    if (!id || !from) return;
    this.continuing = null;
    if (from !== id) files.appendScreenLog({ t: "continues", session: id, from, at: Date.now() });
  }

  private sessionId(): string | null {
    return this.hub.agent()?.sessionId ?? this.hub.opts.context.sessionId;
  }

  /** Resume session: only once stopped, and one at a time; a second click while one runs does nothing. */
  private async resume(client: Client): Promise<void> {
    if (this.resuming) return;
    try {
      if (!this.hub.stopped()) throw new Error("The session is still running.");
      const sessionId = this.sessionId();
      const { onSwitch } = this.hub.opts;
      if (!onSwitch || !sessionId) throw new Error("There is no session to resume.");
      this.resuming = true;
      await onSwitch({ kind: "resume", sessionId, before: this.hub.transcript().snapshot() as UIMessage[] });
    } catch (e) {
      replyError(client, e);
    } finally {
      this.resuming = false;
    }
  }

  /** The HISTORY_TYPES messages. */
  async answer(client: Client, msg: ClientMsg): Promise<void> {
    const { history, onSwitch } = this.hub.opts;
    try {
      if (msg.type === "list-sessions") {
        if (!history) throw new Error("History is not available.");
        const sessions = await history.list();
        client.send({ type: "sessions", sessions, current: this.hub.opts.context.sessionId });
      } else if (msg.type === "preview-session") {
        if (!history) throw new Error("History is not available.");
        if (typeof msg.sessionId !== "string" || !SESSION_ID.test(msg.sessionId)) throw new Error("That is not a session id.");
        const { cwd, messages } = await history.preview(msg.sessionId);
        client.send({ type: "session-preview", sessionId: msg.sessionId, cwd, messages: JSON.parse(JSON.stringify(messages)) as unknown[] });
      } else if (msg.type === "search-sessions") {
        if (!history?.search) throw new Error("Searching sessions is not available.");
        if (typeof msg.query !== "string") throw new Error("That is not a search.");
        const matches = await history.search(msg.query);
        client.send({ type: "session-matches", query: msg.query, matches });
      } else if (msg.type === "resume-session") {
        await this.resume(client);
      } else if (msg.type === "switch-session" || msg.type === "new-session") {
        if (!onSwitch) throw new Error("Switching sessions is not available.");
        if (msg.type === "new-session") return await onSwitch({ kind: "new" });
        if (typeof msg.sessionId !== "string" || !SESSION_ID.test(msg.sessionId)) throw new Error("That is not a session id.");
        await onSwitch({ kind: "fork", sessionId: msg.sessionId });
      }
    } catch (e) {
      replyError(client, e);
    }
  }

  /** Checks a rewind request and asks main to continue the session cut before that message. */
  async rewind(client: Client, messageId: unknown): Promise<void> {
    try {
      const { onSwitch } = this.hub.opts;
      if (!onSwitch) throw new Error("Rewinding is not available.");
      if (this.hub.busy()) throw new Error("Stop the turn before rewinding.");
      const sessionId = this.sessionId();
      if (!sessionId) throw new Error("There is nothing to rewind yet.");
      const hit = typeof messageId === "string" ? this.hub.transcript().rewindTo(messageId) : null;
      if (!hit) throw new Error("That message is no longer in the chat.");
      const before: UIMessage[] = hit.before;
      await onSwitch({ kind: "rewind", sessionId, messageId: hit.message.id, fromEnd: hit.fromEnd, text: promptText(hit.message), before });
    } catch (e) {
      replyError(client, e);
    }
  }
}
