import {
  query as sdkQuery,
  type CanUseTool,
  type McpSdkServerConfigWithInstance,
  type ModelUsage,
  type Options,
  type SDKRateLimitInfo,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type SettingSource,
  type StopHookInput,
  type SyncHookJSONOutput,
} from "@anthropic-ai/claude-agent-sdk";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { EventType, type StreamChunk } from "@tanstack/ai";
import { translateSdkStream, type AgentSdkMessage } from "@tanstack/ai-claude-code";
import { Channel, normalizeResult, toAgentSdk } from "./agui.js";
import { assertAccount, assertSubscription } from "../cli/env.js";
import type { UsageUpdate } from "../session/hub.js";
import { EFFORT_LEVELS, type EffortLevel, type ImageInput, type ModelOption, type RateLimit, type SlashCommandInfo, type SubagentInfo, type UsageInfo } from "../../shared/protocol.js";
import { SubagentTracker } from "./subagents.js";
import { bashWriteTargets } from "./bash.js";

/** A plain string, or image blocks followed by the text when the user pasted images. */
export function userContent(text: string, images: ImageInput[]): SDKUserMessage["message"]["content"] {
  if (!images.length) return text;
  return [
    ...images.map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mimeType as "image/png", data: i.data } })),
    ...(text ? [{ type: "text" as const, text }] : []),
  ];
}

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => Query;

export type AgentConfig = {
  claudePath: string;
  env: Record<string, string | undefined>;
  cwd: string;
  /** Session to fork from; null for a bare start. */
  forkOf: string | null;
  /** With forkOf: keep the forked conversation only up to this message uuid (a rewind). */
  resumeAt?: string | null;
  /**
   * Resume a session: in place (`fork: false`, the same session id goes on) or as a copy.
   * Takes the place of forkOf, which always forks.
   */
  resume?: { id: string; fork: boolean } | null;
  /** Bare start only: the user trusted this folder's project settings. */
  trusted: boolean;
  appendPrompt: string;
  /** null keeps the settings' defaultMode. */
  permissionMode?: Options["permissionMode"] | null;
  /** Model to start with; null or absent keeps the settings' default. */
  model?: string | null;
  /** Effort to start with; null or absent keeps the default. */
  effort?: EffortLevel | null;
  mcp: McpSdkServerConfigWithInstance;
  canUseTool: CanUseTool;
  /** AG-UI thread id of the app session. */
  threadId: string;
  /** Stop hook: may send the turn back once with a reason (the build contract reminder). */
  onStop?: (input: StopHookInput) => SyncHookJSONOutput | Promise<SyncHookJSONOutput>;
  /** A file edit finished (Edit, Write, MultiEdit, NotebookEdit). */
  onEdit?: (input: EditInput) => void;
  /** A file edit or a Bash command (GATED_TOOLS) is about to run: `{}` lets it through, a PreToolUse deny stops it with a reason. */
  beforeEdit?: (input: EditInput) => SyncHookJSONOutput | Promise<SyncHookJSONOutput>;
  /** The bundled plugin folder (`src/plugin`): its skills show as `/vc:<name>`. */
  pluginDir?: string;
};

/** What the PreToolUse hook passes on about an edit. */
export type EditInput = { toolName: string; toolInput: unknown };

/** Plugin name prefix of the bundled plugin's commands (`src/plugin/.claude-plugin/plugin.json`). */
export const PLUGIN_PREFIX = "vc:";

/** True when the session lists a command of the bundled plugin, so the plugin loaded. */
export function hasPluginCommands(commands: { name: string }[]): boolean {
  return commands.some((c) => c.name.startsWith(PLUGIN_PREFIX));
}

/** Tools whose success means code was written. */
export const EDIT_TOOLS = "Edit|Write|MultiEdit|NotebookEdit";

/** Tools the mixed-pick gate looks at before they run: the edit tools, and Bash for commands that plainly write files. */
export const GATED_TOOLS = `${EDIT_TOOLS}|Bash`;

/** The file an edit tool writes: `file_path`, or `notebook_path` for NotebookEdit; null when it names none. */
export function editTarget(toolName: string, input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const key = toolName === "NotebookEdit" ? "notebook_path" : "file_path";
  const v = (input as Record<string, unknown>)[key];
  return typeof v === "string" && v ? v : null;
}

/**
 * The paths a gated tool call writes: an edit tool's one file, or what a Bash command plainly writes
 * (bashWriteTargets, which leaves out what it cannot tell). Relative paths are read from the project folder.
 */
export function writeTargets(toolName: string, input: unknown): string[] {
  if (toolName === "Bash") {
    const command = input && typeof input === "object" ? (input as Record<string, unknown>).command : undefined;
    return typeof command === "string" ? bashWriteTargets(command) : [];
  }
  const target = editTarget(toolName, input);
  return target === null ? [] : [target];
}

/** The real path of `p`, or of its nearest existing ancestor with the rest appended (a new file is not there yet). */
function realish(p: string): string {
  const rest: string[] = [];
  let at = p;
  for (;;) {
    try {
      return join(realpathSync(at), ...rest.reverse());
    } catch {
      const up = dirname(at);
      if (up === at) return p;
      rest.push(basename(at));
      at = up;
    }
  }
}

const within = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/**
 * True when `target` (relative paths read from `cwd`) is inside `cwd` and in none of `exempt`.
 * Symlinks are resolved on both sides, so `/tmp/x` and `/private/tmp/x` are the same folder.
 */
export function insideProject(target: string, cwd: string, exempt: string[] = []): boolean {
  const t = realish(resolve(cwd, target));
  if (!within(t, realish(resolve(cwd)))) return false;
  return !exempt.some((e) => within(t, realish(resolve(e))));
}

/**
 * The app's SDK hooks: Stop for the contract reminder, PostToolUse on edits to mark a contract built,
 * PreToolUse on edits and Bash (GATED_TOOLS) for the mixed-pick gate.
 */
export function hooksFor(cfg: Pick<AgentConfig, "onStop" | "onEdit" | "beforeEdit">): Options["hooks"] | undefined {
  const hooks: NonNullable<Options["hooks"]> = {};
  const onStop = cfg.onStop;
  const onEdit = cfg.onEdit;
  const beforeEdit = cfg.beforeEdit;
  if (onStop) hooks.Stop = [{ hooks: [async (input) => (input.hook_event_name === "Stop" ? await onStop(input) : {})] }];
  if (beforeEdit) {
    hooks.PreToolUse = [
      {
        matcher: GATED_TOOLS,
        hooks: [async (input) => (input.hook_event_name === "PreToolUse" ? await beforeEdit({ toolName: input.tool_name, toolInput: input.tool_input }) : {})],
      },
    ];
  }
  if (onEdit) {
    hooks.PostToolUse = [
      {
        matcher: EDIT_TOOLS,
        hooks: [
          async (input) => {
            if (input.hook_event_name === "PostToolUse") onEdit({ toolName: input.tool_name, toolInput: input.tool_input });
            return {};
          },
        ],
      },
    ];
  }
  return Object.keys(hooks).length ? hooks : undefined;
}

export type AgentEvents = {
  onReady: (sessionId: string | null) => void;
  /** One AG-UI chunk of the turn at the head of the queue. */
  onChunk: (chunk: StreamChunk) => void;
  onSessionId: (sessionId: string) => void;
  onAuthFailed: (error: Error) => void;
  onBusy: (busy: boolean) => void;
  onExit: (error?: Error) => void;
  /** Model, context fill, cost estimate, tokens and plan limits as they become known. */
  onUsage?: (update: UsageUpdate) => void;
  /** The slash commands and skills the session offers. */
  onCommands?: (commands: SlashCommandInfo[]) => void;
  /** A subagent started, did something or ended. */
  onSubagent?: (subagent: SubagentInfo) => void;
  /** A subagent made the tool call `toolUseId` (AskerIndex). */
  onSubagentCall?: (toolUseId: string, taskId: string) => void;
};

/** True for a message a subagent produced: it belongs to its Agent tool call, not to a turn. */
export function isSubagentMessage(msg: SDKMessage): boolean {
  return Boolean((msg as { parent_tool_use_id?: string | null }).parent_tool_use_id);
}

/** The SDK's model list as switcher options; effort levels vc does not know are dropped. */
export function modelOptions(models: Awaited<ReturnType<Query["supportedModels"]>>): ModelOption[] {
  return models.map((m) => ({
    value: m.value,
    displayName: m.displayName,
    description: m.description,
    resolvedModel: m.resolvedModel ?? null,
    efforts: m.supportsEffort === false ? [] : (m.supportedEffortLevels ?? []).filter((e): e is EffortLevel => (EFFORT_LEVELS as readonly string[]).includes(e)),
  }));
}

/** Token totals across every model the session used (main loop, subagents, compaction). */
export function sumModelUsage(modelUsage: Record<string, ModelUsage> | undefined): UsageInfo["tokens"] {
  const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const m of Object.values(modelUsage ?? {})) {
    t.input += m.inputTokens ?? 0;
    t.output += m.outputTokens ?? 0;
    t.cacheRead += m.cacheReadInputTokens ?? 0;
    t.cacheWrite += m.cacheCreationInputTokens ?? 0;
  }
  return t;
}

/**
 * A rate_limit_event as a meter reading. The SDK does not document the scale of `utilization`
 * on this event (the /usage API uses 0-100), so a value of 1 or less is read as a fraction.
 */
export function rateLimitReading(info: SDKRateLimitInfo): RateLimit {
  const u = typeof info.utilization === "number" ? (info.utilization <= 1 ? info.utilization * 100 : info.utilization) : null;
  return { window: info.rateLimitType ?? "plan", utilization: u === null ? null : Math.round(u), resetsAt: info.resetsAt ?? null, status: info.status };
}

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
    // In place, the session keeps the trust answer it ran with; a fork's folder was trusted by the CLI.
    settingSources: settingSourcesFor(cfg.resume ? (cfg.resume.fork ? cfg.resume.id : null) : cfg.forkOf, cfg.trusted),
    canUseTool: cfg.canUseTool,
    includePartialMessages: true,
    // The subagent viewer shows what subagents write, not only their tool calls.
    forwardSubagentText: true,
    // The viewer has a Stop per subagent (D5): the main Stop then spares background agents.
    perTaskStopAffordance: true,
    // show_screen is allowed by CardBroker.canUseTool when mcpServer.source is "sdk"; a bare
    // allowedTools entry would shadow canUseTool (SDK warning CLAUDE_SDK_CAN_USE_TOOL_SHADOWED).
    mcpServers: { vc: cfg.mcp },
    toolConfig: { askUserQuestion: { previewFormat: "html" } },
    systemPrompt: { type: "preset", preset: "claude_code", append: cfg.appendPrompt },
    ...resumeOptions(cfg),
    ...(cfg.permissionMode ? { permissionMode: cfg.permissionMode } : {}),
    ...(cfg.model ? { model: cfg.model } : {}),
    ...(cfg.effort ? { effort: cfg.effort } : {}),
    ...(hooksFor(cfg) ? { hooks: hooksFor(cfg) } : {}),
    // vc owns its MCP server: the plugin's own MCP config is never read.
    ...(cfg.pluginDir ? { plugins: [{ type: "local" as const, path: cfg.pluginDir, skipMcpDiscovery: true }] } : {}),
  };
}

/** resume, forkSession and resumeSessionAt: a fork copies the session, an in-place resume goes on in it. */
function resumeOptions(cfg: AgentConfig): Partial<Options> {
  const r = cfg.resume ?? (cfg.forkOf ? { id: cfg.forkOf, fork: true } : null);
  if (!r) return {};
  return { resume: r.id, ...(r.fork ? { forkSession: true } : {}), ...(cfg.resumeAt ? { resumeSessionAt: cfg.resumeAt } : {}) };
}

const stamp = (uuid?: string): Pick<SDKUserMessage, "uuid"> => (uuid ? { uuid: uuid as SDKUserMessage["uuid"] } : {});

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
  private subagents: SubagentTracker;

  constructor(
    private cfg: AgentConfig,
    private events: AgentEvents,
    private queryFn: QueryFn = sdkQuery as QueryFn,
  ) {
    this.subagents = new SubagentTracker(
      (s) => this.events.onSubagent?.(s),
      undefined,
      (call, task) => this.events.onSubagentCall?.(call, task),
    );
  }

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
    void this.refreshContext();
    void this.refreshCommands();
  }

  /** Lists the session's slash commands and skills for the composer's `/` menu. */
  private async refreshCommands(): Promise<void> {
    if (!this.q || this.closed || !this.events.onCommands) return;
    try {
      const list = await this.q.supportedCommands();
      this.events.onCommands(list.map((c) => ({ name: c.name, description: c.description ?? "", argumentHint: c.argumentHint ?? "" })));
    } catch {
      // An older CLI or a closing session: the menu stays empty.
    }
  }

  /** Asks the CLI how full the context window is; the cheap summary, no token-count calls. */
  private async refreshContext(): Promise<void> {
    if (!this.q || this.closed || !this.events.onUsage) return;
    try {
      const c = await this.q.getContextUsage({ detail: "summary" });
      this.events.onUsage({ fields: { model: c.model || null, context: { tokens: c.totalTokens, max: c.rawMaxTokens, percent: c.percentage } } });
    } catch {
      // An older CLI or a closing session: the meter keeps its last reading.
    }
  }

  private turnsDone = 0;

  private onUsageMessage(msg: SDKMessage): void {
    if (!this.events.onUsage) return;
    if (msg.type === "system" && msg.subtype === "init") this.events.onUsage({ fields: { model: msg.model } });
    else if (msg.type === "rate_limit_event") this.events.onUsage({ rateLimit: rateLimitReading(msg.rate_limit_info) });
    else if (msg.type === "result") {
      this.events.onUsage({
        fields: { costUsd: msg.total_cost_usd, tokens: sumModelUsage(msg.modelUsage), turns: ++this.turnsDone, lastTurnMs: msg.duration_ms },
      });
      void this.refreshContext();
    }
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
        this.onUsageMessage(msg);
        this.subagents.handle(msg);
        // A turn the CLI started on its own (a finished background task, a notice a fork carried over),
        // or output after a stray result closed the waiting turn: give it a run, so it shows and counts as busy.
        // A background subagent's output is not a turn: it has no result to end one.
        const opens = (msg.type === "assistant" || msg.type === "stream_event") && !isSubagentMessage(msg);
        const head = this.turns[0] ?? (opens ? this.openTurn() : undefined);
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
      this.subagents.stopAll();
      this.events.onExit();
    } catch (e) {
      this.abortTurns(e as Error);
      this.subagents.stopAll();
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

  /** Queues a turn for the next result and starts translating it; busy until that result. */
  private openTurn(runId?: string): Turn {
    const turn: Turn = { chan: new Channel<AgentSdkMessage>() };
    this.turns.push(turn);
    this.runTurn(turn, runId ?? `run-${randomUUID()}`);
    this.setBusy(true);
    return turn;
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

  /**
   * `runId` is the id the browser made for this turn; without one the server makes its own.
   * `uuid` becomes the message's id in the stored session, so a rewind can find it there.
   */
  send(text: string, runId?: string, images: ImageInput[] = [], uuid?: string): void {
    if (this.closed) throw new Error("the agent has stopped");
    this.openTurn(runId);
    this.queue.push({ type: "user", message: { role: "user", content: userContent(text, images) }, parent_tool_use_id: null, ...stamp(uuid) });
    this.setBusy(true);
    this.wake?.();
  }

  /** Adds a user message to the conversation without starting a turn: Claude reads it with the next prompt. */
  append(text: string, uuid?: string): void {
    if (this.closed) throw new Error("the agent has stopped");
    this.queue.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null, shouldQuery: false, ...stamp(uuid) });
    this.wake?.();
  }

  async interrupt(): Promise<void> {
    if (this.q && !this.closed) await this.q.interrupt().catch(() => undefined);
  }

  /** Stops one subagent (its task id), not the turn; it ends with a task_notification of status stopped. */
  async stopTask(taskId: string): Promise<void> {
    await this.live().stopTask(taskId);
  }

  private live(): Query {
    if (!this.q || this.closed) throw new Error("Claude Code has stopped.");
    return this.q;
  }

  /** The switcher's controls over the running query. Each rejects when the SDK refuses. */
  readonly control = {
    /** null goes back to the default model. */
    setModel: async (model: string | null): Promise<void> => {
      await this.live().setModel(model ?? undefined);
    },
    /** Resolves with the mode now in effect, which may differ from the one asked for. */
    setMode: async (mode: NonNullable<Options["permissionMode"]>): Promise<string> => {
      const r = await this.live().setPermissionMode(mode);
      return r?.mode ?? mode;
    },
    /** Effort has no setter on Query: it goes through the session's flag settings. null clears it. */
    setEffort: async (effort: EffortLevel | null): Promise<void> => {
      await this.live().applyFlagSettings({ effortLevel: effort });
    },
    models: async (): Promise<ModelOption[]> => modelOptions(await this.live().supportedModels()),
  };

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
