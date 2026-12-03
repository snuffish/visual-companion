import {
  query as sdkQuery,
  type CanUseTool,
  type McpSdkServerConfigWithInstance,
  type Options,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type SettingSource,
} from "@anthropic-ai/claude-agent-sdk";
import { randomUUID } from "node:crypto";
import { EventType, type StreamChunk } from "@tanstack/ai";
import { translateSdkStream, type AgentSdkMessage } from "@tanstack/ai-claude-code";
import { Channel, normalizeResult, toAgentSdk } from "./agui.js";
import { assertAccount, assertSubscription } from "./env.js";

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => Query;

export type AgentConfig = {
  claudePath: string;
  env: Record<string, string | undefined>;
  cwd: string;
  /** Session to fork from; null for a bare start. */
  forkOf: string | null;
  /** Bare start only: the user trusted this folder's project settings. */
  trusted: boolean;
  appendPrompt: string;
  /** null keeps the settings' defaultMode. */
  permissionMode?: Options["permissionMode"] | null;
  mcp: McpSdkServerConfigWithInstance;
  canUseTool: CanUseTool;
  /** AG-UI thread id of the app session. */
  threadId: string;
};

export type AgentEvents = {
  onReady: (sessionId: string | null) => void;
  /** One AG-UI chunk of the turn at the head of the queue. */
  onChunk: (chunk: StreamChunk) => void;
  onSessionId: (sessionId: string) => void;
  onAuthFailed: (error: Error) => void;
  onBusy: (busy: boolean) => void;
  onExit: (error?: Error) => void;
};

/**
 * Project and local settings run hooks on start. A fork's cwd was already trusted by the CLI;
 * a bare start loads them only after the trust card says yes.
 */
export function settingSourcesFor(forkOf: string | null, trusted: boolean): SettingSource[] {
  return forkOf || trusted ? ["user", "project", "local"] : ["user"];
}

export function buildOptions(cfg: AgentConfig): Options {
  return {
    pathToClaudeCodeExecutable: cfg.claudePath,
    env: cfg.env,
    cwd: cfg.cwd,
    settingSources: settingSourcesFor(cfg.forkOf, cfg.trusted),
    canUseTool: cfg.canUseTool,
    includePartialMessages: true,
    // show_screen is allowed by CardBroker.canUseTool when mcpServer.source is "sdk"; a bare
    // allowedTools entry would shadow canUseTool (SDK warning CLAUDE_SDK_CAN_USE_TOOL_SHADOWED).
    mcpServers: { vc: cfg.mcp },
    toolConfig: { askUserQuestion: { previewFormat: "html" } },
    systemPrompt: { type: "preset", preset: "claude_code", append: cfg.appendPrompt },
    ...(cfg.forkOf ? { resume: cfg.forkOf, forkSession: true } : {}),
    ...(cfg.permissionMode ? { permissionMode: cfg.permissionMode } : {}),
  };
}

/** One send() to result pair. Its messages go through their own translator, so each turn is one AG-UI run. */
type Turn = { chan: Channel<AgentSdkMessage> };

/** One SDK query with streaming input, fed by the browser's composer. */
export class Agent {
  private queue: SDKUserMessage[] = [];
  private wake: (() => void) | undefined;
  private closed = false;
  private q: Query | null = null;
  private busy = false;
  /** Sent turns whose result has not arrived yet; the SDK answers them in order. */
  private turns: Turn[] = [];
  /** Turns translate one after another so their chunks never interleave. */
  private tail: Promise<void> = Promise.resolve();
  sessionId: string | null = null;

  constructor(
    private cfg: AgentConfig,
    private events: AgentEvents,
    private queryFn: QueryFn = sdkQuery as QueryFn,
  ) {}

  private async *input(): AsyncIterable<SDKUserMessage> {
    while (!this.closed) {
      const next = this.queue.shift();
      if (next) yield next;
      else await new Promise<void>((r) => (this.wake = r));
    }
  }

  /** Starts the child and checks billing before any message can reach the model. */
  async start(): Promise<void> {
    this.q = this.queryFn({ prompt: this.input(), options: buildOptions(this.cfg) });
    void this.pump(this.q);
    try {
      assertAccount(await this.q.accountInfo());
    } catch (e) {
      this.fail(e as Error);
      return;
    }
    this.events.onReady(this.sessionId);
  }

  private fail(error: Error): void {
    this.queue = [];
    this.abortTurns(error);
    this.events.onAuthFailed(error);
    this.close();
  }

  private setBusy(busy: boolean): void {
    if (this.busy === busy) return;
    this.busy = busy;
    this.events.onBusy(busy);
  }

  private async pump(q: Query): Promise<void> {
    try {
      for await (const msg of q) {
        if (msg.type === "system" && msg.subtype === "init") {
          try {
            assertSubscription(msg);
          } catch (e) {
            this.fail(e as Error);
            return;
          }
          this.sessionId = msg.session_id;
          this.events.onSessionId(msg.session_id);
        }
        const head = this.turns[0];
        if (head) {
          head.chan.push(toAgentSdk(normalizeResult(msg)));
          if (msg.type === "result") {
            head.chan.end();
            this.turns.shift();
          }
        }
        if (msg.type === "result") this.setBusy(false);
      }
      this.abortTurns(new Error("Claude Code stopped."));
      this.events.onExit();
    } catch (e) {
      this.abortTurns(e as Error);
      if (this.closed) this.events.onExit();
      else this.events.onExit(e as Error);
    }
  }

  /** Ends every open turn with an error: the translator closes its tool calls, then we send RUN_ERROR. */
  private abortTurns(error: Error): void {
    const open = this.turns;
    this.turns = [];
    for (const t of open) t.chan.fail(error);
  }

  private runTurn(turn: Turn, runId: string): void {
    const ctx = { model: "claude", runId, threadId: this.cfg.threadId, genId: () => randomUUID() };
    this.tail = this.tail.then(async () => {
      try {
        for await (const chunk of translateSdkStream(turn.chan, ctx)) this.events.onChunk(chunk as StreamChunk);
      } catch (e) {
        const message = (e as Error).message;
        this.events.onChunk({ type: EventType.RUN_ERROR, runId, message, code: "agent_stopped", error: { message, code: "agent_stopped" }, timestamp: Date.now() } as StreamChunk);
      }
    });
  }

  /** `runId` is the id the browser made for this turn; without one the server makes its own. */
  send(text: string, runId?: string): void {
    if (this.closed) throw new Error("the agent has stopped");
    const turn: Turn = { chan: new Channel<AgentSdkMessage>() };
    this.turns.push(turn);
    this.runTurn(turn, runId ?? `run-${randomUUID()}`);
    this.queue.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });
    this.setBusy(true);
    this.wake?.();
  }

  async interrupt(): Promise<void> {
    if (this.q && !this.closed) await this.q.interrupt().catch(() => undefined);
  }

  /** Ends input and kills the SDK child. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.wake?.();
    this.q?.close();
  }

  get isClosed(): boolean {
    return this.closed;
  }
}
