import { chmodSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import { EventType, type StreamChunk } from "@tanstack/ai";
import { STOPPED_CODE } from "../agent/agui.js";
import { checkImages, checkMessage } from "./caps.js";
import { realClock, type Clock } from "../cli/lifecycle.js";
import { CardBroker } from "../agent/permissions.js";
import type { UIMessage } from "@tanstack/ai";
import { SESSION_ID } from "./history.js";
import { CAPS, EFFORT_LEVELS, EMPTY_USAGE, PERMISSION_MODES, type EffortLevel, type ModelOption, type SessionSettings, type VcPermissionMode, type SessionSummary, type SessionMatch, type AuthState, type ClientMsg, type ScreenDiffResult, type Handover, type ImageInput, type RateLimit, type ServerMsg, type SessionContext, type SlashCommandInfo, type SubagentInfo, type UsageInfo } from "../../shared/protocol.js";

/** One reading from the agent: fields to overwrite, and/or one rate-limit window. */
export type UsageUpdate = { fields?: Partial<Omit<UsageInfo, "rateLimits">>; rateLimit?: RateLimit };
import { Transcript } from "../agent/transcript.js";
import { bashContext, runShell, type ShellFn } from "../agent/bash.js";
import { promptText } from "./history.js";
import { ScreenBroker, type ScreenOutcome } from "../screens/show-screen.js";
import { restoredAnswerText, type FoundScreens } from "../screens/screen-log.js";
import { headSha } from "../util/git.js";
import { ContractStore, GENERATED_SCREEN } from "../decisions/contract.js";
import { readResultsLog } from "../decisions/decisions.js";
import { mixGateReason, pendingMix } from "../decisions/mix-gate.js";
import { editTarget, insideProject, type EditInput } from "../agent/agent.js";
import type { SyncHookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import { renderExport } from "../decisions/export.js";
import { saveDecision } from "../decisions/decision-record.js";
import type { SessionFiles } from "./session-files.js";
import { shellQuote } from "../util/shell-quote.js";

export type Client = { send: (msg: ServerMsg) => void };

/** The running query's switcher controls (Agent.control). Each rejects when the SDK refuses. */
export type SessionControl = {
  setModel: (model: string | null) => Promise<void>;
  /** Resolves with the mode now in effect. */
  setMode: (mode: VcPermissionMode) => Promise<string>;
  setEffort: (effort: EffortLevel | null) => Promise<void>;
  models: () => Promise<ModelOption[]>;
};

export type AgentLike = {
  /** Model, mode and effort switching; absent on agents that cannot switch. */
  control?: SessionControl;
  send: (text: string, runId?: string, images?: ImageInput[], uuid?: string) => void;
  /** Adds a message to the conversation without starting a turn. */
  append?: (text: string, uuid?: string) => void;
  interrupt: () => Promise<void>;
  close: () => void;
  sessionId: string | null;
  /** True once the agent has stopped; sends to it throw. */
  isClosed?: boolean;
};

const AGENT_STOPPED = "Claude Code has stopped. Start a new session or open one from History.";

export const DISCONNECT_GRACE_MS = 30_000;
/** A client-made run id is echoed on the wire, so it must be a short plain token. */
const RUN_ID = /^[A-Za-z0-9_.:-]{1,100}$/;

/** Claude Code's wording when the server rejects CLAUDE_CODE_OAUTH_TOKEN (seen 2026-12-03, and spike P1 for a bogus token). */
export const TOKEN_REJECTED = /Not logged in|OAuth access token is invalid|OAuth token has (been revoked|expired)/i;
export const TOKEN_REJECTED_NOTICE =
  "Claude rejected the token in ~/.claude/settings.api-key.json. Run `claude setup-token`, save the new token there, then restart vc.";

export type HubOptions = {
  /** Pixel diff of two shown screens for the compare view; absent when no browser is wired. */
  diffScreens?: (before: string, after: string, width?: number) => Promise<ScreenDiffResult>;
  /** The screen frame's CSS, for the session export; absent when the web app is not built. */
  frameCss?: () => string;
  files: SessionFiles;
  context: SessionContext;
  screenUrl: (id: string) => string;
  /** AG-UI thread id; the Agent's translators use the same one. */
  threadId?: string;
  onClientsChanged?: (n: number) => void;
  onBusyChanged?: (busy: boolean) => void;
  onHandover?: (h: Handover) => void;
  /** Past sessions for the History panel. */
  history?: {
    list: () => Promise<SessionSummary[]>;
    preview: (sessionId: string) => Promise<{ cwd: string; messages: UIMessage[] }>;
    /** Listed sessions whose conversation mentions the words. */
    search?: (query: string) => Promise<SessionMatch[]>;
  };
  /** Stop this session and start another: a fork of a past session, or a fresh one in the current folder. */
  onSwitch?: (target: SwitchTarget) => Promise<void>;
  /** Runs `! <cmd>` commands; the real shell by default. */
  shell?: ShellFn;
  /** Reads the HEAD commit of a folder for the decision log; git by default. */
  headSha?: (cwd: string) => Promise<string | null>;
  /** The repository top folder for decision records; git by default. */
  repoRoot?: (cwd: string) => Promise<string>;
  /** The model, effort and mode the first session starts with (null: the user's settings). */
  settings?: { model?: string | null; effort?: EffortLevel | null; mode?: string | null };
  graceMs?: number;
  clock?: Clock;
};

export type SwitchTarget =
  | { kind: "fork"; sessionId: string }
  | { kind: "new" }
  /** Continue this session cut just before one of the user's messages; `before` is the chat up to there. */
  | { kind: "rewind"; sessionId: string; messageId: string; fromEnd: number; text: string; before: UIMessage[] }
  /** Start Claude Code again on the same session, in place (after it stopped); `before` is the chat so far. */
  | { kind: "resume"; sessionId: string; before: UIMessage[] };

/** Messages that still work after the agent stopped: they are how the user moves on. */
const HISTORY_TYPES = new Set(["list-sessions", "preview-session", "search-sessions", "switch-session", "new-session", "resume-session"]);

/**
 * The app session: browser tabs, chat log, cards, the current screen and the agent.
 * Every tab sees the same state; the first answer to a card wins.
 */
export class Hub {
  readonly cards: CardBroker;
  readonly screens: ScreenBroker;
  readonly contracts: ContractStore;
  private clients = new Set<Client>();
  /** Changes on a session switch, so every tab starts a fresh chat. */
  threadId: string;
  private transcript = new Transcript();
  private auth: AuthState = "starting";
  private busy = false;
  private usage: UsageInfo = EMPTY_USAGE;
  private commands: SlashCommandInfo[] = [];
  /** This session's subagents by task id, in start order. */
  private subagents = new Map<string, SubagentInfo>();
  private handover: Handover | null = null;
  private stopped = false;

  /** Claude Code stopped or the app is stopping: no screen can be answered until a resume. */
  get isStopped(): boolean {
    return this.stopped;
  }
  private agent: AgentLike | null = null;
  /** Switcher values in effect; they carry over to the next session (rewind, fork, new, resume). */
  private settings: SessionSettings;
  private grace: unknown = null;
  private clock: Clock;

  constructor(private opts: HubOptions) {
    this.clock = opts.clock ?? realClock;
    this.threadId = opts.threadId ?? randomUUID();
    this.settings = { model: opts.settings?.model ?? null, effort: opts.settings?.effort ?? null, mode: opts.settings?.mode ?? null, models: [] };
    this.cards = new CardBroker({
      onCard: (card) => this.broadcast({ type: "card", card }),
      onClosed: (id) => this.broadcast({ type: "card-closed", id }),
    });
    this.screens = new ScreenBroker(opts.files, {
      onScreen: (screen) => this.broadcast({ type: "screen", screen }),
      onClosed: (id, status) => this.broadcast({ type: "screen-closed", id, status }),
    }, opts.screenUrl, undefined, () => (this.opts.headSha ?? headSha)(this.opts.context.cwd));
    this.contracts = new ContractStore(opts.files, (contract) => this.broadcast({ type: "contract", contract }));
  }

  /** The agent's Stop hook: the contract reminder, only while a tab is open to compare in. */
  onStop(input: { stop_hook_active?: boolean }): { decision?: "block"; reason?: string } {
    return this.contracts.stopCheck(input, this.clients.size > 0);
  }

  /** The sessions this run continues (restoreSession's lineage); their lines count for the mixed-pick gate. */
  private lineageIds = new Set<string>();

  setLineage(ids: Iterable<string>): void {
    this.lineageIds = new Set(ids);
  }

  /**
   * The agent's PreToolUse hook on edits: a project file edit waits until the user has seen their last
   * mixed pick combined (decisions/mix-gate.ts). Artifact files stay writable. A vc error lets the edit through.
   */
  onBeforeEdit(input: EditInput): SyncHookJSONOutput {
    try {
      const { files } = this.opts;
      const target = editTarget(input.toolName, input.toolInput);
      if (target === null) return {};
      const sessions = new Set(this.lineageIds);
      if (files.session) sessions.add(files.session);
      const own = readResultsLog(files.dir).filter((l) => typeof l.session === "string" && sessions.has(l.session));
      const mix = pendingMix([...files.inherited, ...own]);
      if (!mix || !insideProject(target, this.opts.context.cwd, [files.root])) return {};
      return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: mixGateReason(mix) } };
    } catch (e) {
      process.stderr.write(`vc: the mixed-pick check failed, so the edit goes through: ${(e as Error).message}\n`);
      return {};
    }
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
    client.send(this.hello());
    this.opts.onClientsChanged?.(this.clients.size);
  }

  private hello(): ServerMsg {
    return {
      type: "hello",
      context: this.opts.context,
      auth: this.auth,
      threadId: this.threadId,
      messages: this.transcript.snapshot(),
      cards: this.cards.cards(),
      screen: this.screens.current(),
      busy: this.busy,
      handover: this.handover,
      stopped: this.stopped,
      usage: this.usage,
      commands: this.commands,
      screens: this.screens.history(),
      contract: this.contracts.status(),
      resumable: this.resumable,
      settings: this.sessionSettings(),
      subagents: [...this.subagents.values()],
    };
  }

  /** The switcher's values in effect: main starts the next session with them. */
  sessionSettings(): SessionSettings {
    return { ...this.settings, models: [...this.settings.models] };
  }

  private broadcastSettings(): void {
    this.broadcast({ type: "session-settings", settings: this.sessionSettings() });
  }

  /** The SDK's model list, once per agent; an older CLI without it leaves the menu at Default. */
  private async loadModels(agent: AgentLike): Promise<ModelOption[]> {
    if (!agent.control) return [];
    if (this.settings.models.length) return this.settings.models;
    const models = await agent.control.models();
    if (this.agent === agent) {
      this.settings = { ...this.settings, models };
      this.broadcastSettings();
    }
    return models;
  }

  /** Effort levels the model takes; for Default, the default row's, else every level any model takes. */
  private effortsFor(model: string | null, models: ModelOption[]): EffortLevel[] {
    const current = this.usage.model;
    const row =
      model !== null
        ? models.find((m) => m.value === model)
        : (models.find((m) => m.value === "default") ?? models.find((m) => current !== null && (m.value === current || m.resolvedModel === current)));
    if (row) return row.efforts;
    return EFFORT_LEVELS.filter((e) => models.some((m) => m.efforts.includes(e)));
  }

  /**
   * set-model, set-mode, set-effort: checked here, applied through the SDK, and broadcast as the value
   * in effect. When the SDK refuses, every tab gets the previous values back with the error.
   */
  private async changeSetting(client: Client, msg: Extract<ClientMsg, { type: "set-model" | "set-mode" | "set-effort" }>): Promise<void> {
    const agent = this.agent;
    const before = { model: this.settings.model, effort: this.settings.effort, mode: this.settings.mode };
    try {
      if (!agent?.control) throw new Error("Wait for Claude Code to start.");
      if (agent.isClosed) throw new Error(AGENT_STOPPED);
      const control = agent.control;
      if (msg.type === "set-model") {
        const model = msg.model;
        if (model !== null) {
          if (typeof model !== "string") throw new Error("model must be text");
          const models = await this.loadModels(agent);
          if (!models.some((m) => m.value === model)) throw new Error(`Unknown model: ${model.slice(0, 80)}`);
        }
        await control.setModel(model);
        this.settings = { ...this.settings, model };
      } else if (msg.type === "set-mode") {
        const mode = msg.mode;
        if (typeof mode !== "string" || !(PERMISSION_MODES as readonly string[]).includes(mode)) {
          throw new Error(`mode must be one of: ${PERMISSION_MODES.join(", ")}`);
        }
        const inEffect = await control.setMode(mode as VcPermissionMode);
        this.settings = { ...this.settings, mode: inEffect };
      } else {
        const effort = msg.effort;
        if (effort !== null) {
          if (typeof effort !== "string" || !(EFFORT_LEVELS as readonly string[]).includes(effort)) throw new Error(`effort must be one of: ${EFFORT_LEVELS.join(", ")}`);
          const allowed = this.effortsFor(this.settings.model, await this.loadModels(agent));
          if (!allowed.includes(effort as EffortLevel)) throw new Error(`This model does not take effort ${effort}${allowed.length ? ` (it takes ${allowed.join(", ")})` : ""}.`);
        }
        await control.setEffort(effort as EffortLevel | null);
        this.settings = { ...this.settings, effort: effort as EffortLevel | null };
      }
      this.broadcastSettings();
    } catch (e) {
      this.settings = { ...this.settings, ...before };
      this.broadcastSettings();
      client.send({ type: "error", message: (e as Error).message });
    }
  }

  /** Stopped with vc still running and a session to go back to: the pane offers Resume. */
  get resumable(): boolean {
    return this.stopped && !this.final && !this.handover && Boolean(this.opts.onSwitch) && Boolean(this.agent?.sessionId ?? this.opts.context.sessionId);
  }

  private resuming = false;

  /** Resume session: only once stopped, and one at a time; a second click while one runs does nothing. */
  private async resume(client: Client): Promise<void> {
    if (this.resuming) return;
    try {
      if (!this.stopped) throw new Error("The session is still running.");
      const sessionId = this.agent?.sessionId ?? this.opts.context.sessionId;
      if (!this.opts.onSwitch || !sessionId) throw new Error("There is no session to resume.");
      this.resuming = true;
      await this.opts.onSwitch({ kind: "resume", sessionId, before: this.transcript.snapshot() as UIMessage[] });
    } catch (e) {
      client.send({ type: "error", message: (e as Error).message });
    } finally {
      this.resuming = false;
    }
  }

  /**
   * Leaves the current session for another: open cards are denied, a waiting screen is cancelled,
   * and every tab gets a hello with a new thread id and the new session's history.
   * The caller has already stopped the old agent; it attaches the new one when it is ready.
   */
  reset(context: SessionContext, history: UIMessage[] = []): void {
    this.cards.cancelAll("The user switched to another session.");
    this.screens.cancel("switch");
    this.continuing = null;
    this.opts.files.inherited = [];
    this.lineageIds = new Set();
    this.useSession(context.sessionId);
    this.contracts.clear();
    this.agent = null;
    this.opts.context = context;
    this.threadId = randomUUID();
    this.transcript = new Transcript(history);
    this.auth = "starting";
    this.usage = EMPTY_USAGE;
    this.commands = [];
    this.subagents = new Map();
    this.stopped = false;
    if (this.busy) {
      this.busy = false;
      this.opts.onBusyChanged?.(false);
    }
    this.broadcast(this.hello());
  }

  private async answerHistory(client: Client, msg: ClientMsg): Promise<void> {
    try {
      if (msg.type === "list-sessions") {
        if (!this.opts.history) throw new Error("History is not available.");
        const sessions = await this.opts.history.list();
        client.send({ type: "sessions", sessions, current: this.opts.context.sessionId });
      } else if (msg.type === "preview-session") {
        if (!this.opts.history) throw new Error("History is not available.");
        if (typeof msg.sessionId !== "string" || !SESSION_ID.test(msg.sessionId)) throw new Error("That is not a session id.");
        const { cwd, messages } = await this.opts.history.preview(msg.sessionId);
        client.send({ type: "session-preview", sessionId: msg.sessionId, cwd, messages: JSON.parse(JSON.stringify(messages)) as unknown[] });
      } else if (msg.type === "search-sessions") {
        if (!this.opts.history?.search) throw new Error("Searching sessions is not available.");
        if (typeof msg.query !== "string") throw new Error("That is not a search.");
        const matches = await this.opts.history.search(msg.query);
        client.send({ type: "session-matches", query: msg.query, matches });
      } else if (msg.type === "resume-session") {
        await this.resume(client);
      } else if (msg.type === "switch-session" || msg.type === "new-session") {
        if (!this.opts.onSwitch) throw new Error("Switching sessions is not available.");
        if (msg.type === "new-session") return await this.opts.onSwitch({ kind: "new" });
        if (typeof msg.sessionId !== "string" || !SESSION_ID.test(msg.sessionId)) throw new Error("That is not a session id.");
        await this.opts.onSwitch({ kind: "fork", sessionId: msg.sessionId });
      }
    } catch (e) {
      client.send({ type: "error", message: (e as Error).message });
    }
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
      this.screens.cancel("tab-lost");
    }, this.opts.graceMs ?? DISCONNECT_GRACE_MS);
  }

  /** History and switching are wired after construction: they need the agent launcher in main. */
  configure(extra: Pick<HubOptions, "history" | "onSwitch" | "diffScreens" | "frameCss">): void {
    Object.assign(this.opts, extra);
  }

  attachAgent(agent: AgentLike): void {
    this.agent = agent;
    void this.loadModels(agent).catch(() => undefined);
  }

  setAuth(auth: AuthState): void {
    this.auth = auth;
    this.broadcast({ type: "auth", auth });
  }

  setContext(patch: Partial<SessionContext>): void {
    Object.assign(this.opts.context, patch);
    if ("sessionId" in patch) this.useSession(patch.sessionId ?? null);
    this.broadcast({ type: "context", context: this.opts.context });
  }

  /** The session this run continues, until the new one's id is known and the link is logged. */
  private continuing: string | null = null;

  /**
   * This run goes on from `from` (a fork, Resume, --continue): once the agent reports its own
   * session id, a `continues` line links the two, so a later fork of this session finds `from`'s
   * contracts and decisions too. Nothing is written for an in-place resume (the same id).
   */
  continueFrom(from: string): void {
    this.continuing = from;
    this.useSession(this.opts.context.sessionId);
  }

  private useSession(id: string | null): void {
    this.opts.files.session = id;
    this.screens.setSession(id);
    const from = this.continuing;
    if (!id || !from) return;
    this.continuing = null;
    if (from !== id) this.opts.files.appendScreenLog({ t: "continues", session: id, from, at: Date.now() });
  }

  setBusy(busy: boolean): void {
    if (this.busy === busy) return;
    this.busy = busy;
    this.opts.onBusyChanged?.(busy);
    this.broadcast({ type: "busy", busy });
  }

  /** One screen diff at a time: each takes two headless screenshots. */
  private diffing = false;

  private async diffScreens(client: Client, msg: Extract<ClientMsg, { type: "diff-screens" }>): Promise<void> {
    const { before, after } = msg;
    if (typeof before !== "string" || typeof after !== "string") return;
    const reply = (r: { diff?: ScreenDiffResult; error?: string }) => client.send({ type: "screen-diff", before, after, ...r });
    if (!this.opts.diffScreens) return reply({ error: "Pixel diff is not available here." });
    if (this.screens.html(before) === null || this.screens.html(after) === null) return reply({ error: "Both screens must be ones shown in this session." });
    if (this.diffing) return reply({ error: "A diff is already running; try again in a moment." });
    this.diffing = true;
    try {
      reply({ diff: await this.opts.diffScreens(before, after, typeof msg.width === "number" ? msg.width : undefined) });
    } catch (e) {
      reply({ error: (e as Error).message });
    } finally {
      this.diffing = false;
    }
  }

  /**
   * The whole session as one HTML file: every screen shown (static, picks marked), what the user sent,
   * the contracts. Written to `export.html` in the session folder and sent to the tab to download.
   */
  exportSession(): Extract<ServerMsg, { type: "session-export" }> {
    try {
      const { files, context } = this.opts;
      const screens: { file: string; html: string; dir?: string }[] = [];
      for (const card of this.screens.history()) {
        const html = this.screens.html(card.id);
        if (html !== null && !GENERATED_SCREEN.test(card.file)) screens.push({ file: card.file, html, dir: this.screens.filesDir(card.id) ?? undefined });
      }
      const date = new Date(this.clock.now());
      const html = renderExport({
        cwd: context.cwd,
        session: this.agent?.sessionId ?? context.sessionId,
        date,
        screens,
        lines: [...files.inherited, ...readResultsLog(files.dir)],
        contracts: this.contracts.all(),
        frameCss: this.opts.frameCss?.() ?? "",
        contentDir: files.content,
        sessionDir: files.dir,
      });
      const path = join(files.dir, "export.html");
      writeFileSync(path, html, { mode: 0o600 });
      chmodSync(path, 0o600);
      const project = basename(context.cwd).replace(/[^\w.-]+/g, "-") || "session";
      return { type: "session-export", name: `${project}-vc-${date.toISOString().slice(0, 10)}.html`, html, path };
    } catch (e) {
      return { type: "session-export", error: (e as Error).message };
    }
  }

  /** Screens whose decision record is being written: a second click waits for the first. */
  private recording = new Set<string>();

  private async saveDecision(client: Client, screen: unknown): Promise<void> {
    if (typeof screen !== "string" || this.recording.has(screen)) return;
    this.recording.add(screen);
    try {
      const path = await saveDecision(
        { contracts: this.contracts, files: this.opts.files, cwd: this.opts.context.cwd, confirm: (t, d) => this.cards.confirm(t, d), repoRoot: this.opts.repoRoot },
        screen,
      );
      this.notice(`Saved the decision for ${screen} to ${path}. vc does not commit it: commit it with the build.`);
    } catch (e) {
      client.send({ type: "error", message: (e as Error).message });
    } finally {
      this.recording.delete(screen);
    }
  }

  /**
   * Brings back the screens an earlier vc run showed in the session this one continues.
   * A screen that was still waiting waits again; its answer goes to Claude as a message.
   */
  restoreScreens(found: FoundScreens): void {
    if (!found.screens.length) return;
    this.screens.restore(found, (o) => this.answerRestored(o));
    const n = found.screens.length;
    const last = found.screens[n - 1]!.file;
    this.transcript.addNotice(
      found.pending
        ? `Brought back ${n === 1 ? "the screen" : `${n} screens`} from before vc stopped. ${last} is waiting again: Send gives your answer to Claude as a message.`
        : `Brought back ${n === 1 ? "the screen" : `${n} screens`} from before vc stopped.`,
    );
    this.broadcast(this.hello());
  }

  private answerRestored(o: ScreenOutcome): void {
    if (o.status !== "sent") return;
    this.submit(restoredAnswerText(o.file, o.result), undefined, o.images);
  }

  /** Every tab replaces its messages with the current transcript. */
  private broadcastSnapshot(): void {
    this.broadcast({
      type: "agui",
      chunk: { type: EventType.MESSAGES_SNAPSHOT, messages: this.transcript.snapshot(), timestamp: Date.now() },
    });
  }

  notice(text: string): void {
    this.transcript.addNotice(text);
    this.broadcastSnapshot();
  }

  /** A subagent started or changed: every tab gets the new entry. */
  updateSubagent(subagent: SubagentInfo): void {
    this.subagents.set(subagent.id, subagent);
    this.broadcast({ type: "subagent", subagent });
  }

  setCommands(commands: SlashCommandInfo[]): void {
    this.commands = commands;
    this.broadcast({ type: "commands", commands });
  }

  /** Merges a usage reading from the agent and sends the whole meter to every tab. */
  updateUsage(update: UsageUpdate): void {
    const u = this.usage;
    const rateLimits = update.rateLimit
      ? [...u.rateLimits.filter((r) => r.window !== update.rateLimit!.window), update.rateLimit]
      : u.rateLimits;
    this.usage = { ...u, ...update.fields, rateLimits };
    this.broadcast({ type: "usage", usage: this.usage });
  }

  /** The user's message: into the transcript, to every tab, then to the agent, under one uuid. */
  submit(text: string, runId?: string, images: ImageInput[] = []): void {
    if (!this.agent) throw new Error("no agent");
    const id = randomUUID();
    // Send first: it throws on a closed agent, and nothing may be added then. Chunks reach onAgentChunk
    // only after a promise hop (Agent.runTurn), so the user message below is still in the transcript first.
    this.agent.send(text, runId, images, id);
    this.transcript.addUser(text, images, id);
    this.broadcastSnapshot();
    this.setBusy(true);
  }

  /** The `! <cmd>` running now; Stop aborts it. */
  private bashRun: AbortController | null = null;

  /** Runs a `! <cmd>` in the session folder; the command and its output join the conversation without a turn. */
  async runBash(command: string): Promise<void> {
    const agent = this.agent;
    if (!agent) throw new Error("no agent");
    const thread = this.threadId;
    const id = randomUUID();
    const ctl = new AbortController();
    this.bashRun = ctl;
    this.transcript.addBashCommand(command, id);
    this.broadcastSnapshot();
    this.setBusy(true);
    try {
      const result = await (this.opts.shell ?? runShell)(command, this.opts.context.cwd, ctl.signal);
      // A switch while it ran: the result belongs to a session that is gone.
      if (thread !== this.threadId) return;
      this.transcript.addBashOutput(result);
      this.broadcastSnapshot();
      if (this.agent === agent) agent.append?.(bashContext(result), id);
    } finally {
      if (this.bashRun === ctl) {
        this.bashRun = null;
        if (thread === this.threadId) this.setBusy(false);
      }
    }
  }

  /** Checks a rewind request and asks main to continue the session cut before that message. */
  private async rewind(client: Client, messageId: unknown): Promise<void> {
    try {
      if (!this.opts.onSwitch) throw new Error("Rewinding is not available.");
      if (this.busy) throw new Error("Stop the turn before rewinding.");
      const sessionId = this.agent?.sessionId ?? this.opts.context.sessionId;
      if (!sessionId) throw new Error("There is nothing to rewind yet.");
      const hit = typeof messageId === "string" ? this.transcript.rewindTo(messageId) : null;
      if (!hit) throw new Error("That message is no longer in the chat.");
      await this.opts.onSwitch({ kind: "rewind", sessionId, messageId: hit.message.id, fromEnd: hit.fromEnd, text: promptText(hit.message), before: hit.before });
    } catch (e) {
      client.send({ type: "error", message: (e as Error).message });
    }
  }

  /** One AG-UI chunk from the agent: into the transcript and out to every tab. */
  onAgentChunk(chunk: StreamChunk): void {
    const capped = capResult(chunk);
    this.transcript.addChunk(capped);
    this.broadcast({ type: "agui", chunk: capped });
    if (capped.type === EventType.RUN_ERROR) this.onRunError(capped);
  }

  private onRunError(chunk: Extract<StreamChunk, { type: "RUN_ERROR" }>): void {
    const code = (chunk as { code?: string }).code;
    // The agent stopping has its own notice (onExit, onAuthFailed).
    if (code === "agent_stopped") return;
    const text = String((chunk as { message?: unknown }).message ?? "").trim();
    if (TOKEN_REJECTED.test(text)) {
      // accountInfo() only reports which credential is configured; the server's verdict arrives here.
      this.setAuth("failed");
      this.notice(TOKEN_REJECTED_NOTICE);
    } else if (code === STOPPED_CODE) this.notice("Stopped.");
    else this.notice(text ? `The turn ended with an error: ${text}` : "The turn ended with an error.");
  }

  handle(client: Client, raw: unknown): void {
    const msg = raw as ClientMsg;
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;
    if (this.handover) return client.send({ type: "error", message: "This session has stopped." });
    if (HISTORY_TYPES.has(msg.type)) return void this.answerHistory(client, msg);
    if (this.stopped) return client.send({ type: "error", message: "This session has stopped." });
    switch (msg.type) {
      case "send": {
        const images = checkImages(msg.images);
        if (!images.ok) return client.send({ type: "error", message: images.error });
        const checked = checkMessage(msg.text, images.value.length > 0);
        if (!checked.ok) return client.send({ type: "error", message: checked.error });
        if (!this.agent) return client.send({ type: "error", message: "Answer the card about this folder's settings first." });
        if (this.agent.isClosed) return client.send({ type: "error", message: AGENT_STOPPED });
        this.submit(checked.value, typeof msg.runId === "string" && RUN_ID.test(msg.runId) ? msg.runId : undefined, images.value);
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
        if (this.screens.isRestored(msg.id)) {
          if (!this.agent) return client.send({ type: "error", message: "Wait for Claude Code to start, then send the screen." });
          if (this.agent.isClosed) return client.send({ type: "error", message: AGENT_STOPPED });
        }
        const images = checkImages(msg.images);
        if (!images.ok) return client.send({ type: "error", message: images.error });
        const r = this.screens.submit(msg.id, msg.result, images.value);
        if (!r.ok && this.screens.current()?.id === msg.id) client.send({ type: "error", message: r.error });
        return;
      }
      case "screen-event":
        if (typeof msg.id === "string") this.screens.event(msg.id, msg.event);
        return;
      case "diff-screens":
        void this.diffScreens(client, msg);
        return;
      case "save-decision":
        void this.saveDecision(client, msg.screen);
        return;
      case "export-session":
        client.send(this.exportSession());
        return;
      case "bash": {
        const checked = checkMessage(msg.command, false);
        if (!checked.ok) return client.send({ type: "error", message: checked.error });
        if (!this.agent) return client.send({ type: "error", message: "Answer the card about this folder's settings first." });
        if (this.agent.isClosed) return client.send({ type: "error", message: AGENT_STOPPED });
        if (this.busy) return client.send({ type: "error", message: "Wait for Claude to finish, or stop the turn, before running a command." });
        void this.runBash(checked.value.trim()).catch((e) => client.send({ type: "error", message: (e as Error).message }));
        return;
      }
      case "rewind":
        void this.rewind(client, msg.messageId);
        return;
      case "set-model":
      case "set-mode":
      case "set-effort":
        void this.changeSetting(client, msg);
        return;
      case "interrupt":
        if (this.bashRun) return void this.bashRun.abort();
        if (!this.agent || !this.busy) return;
        this.cards.cancelAll("The user stopped the turn.");
        this.screens.cancel("interrupt");
        void this.agent.interrupt();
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
    const cancelled = this.screens.cancel("back-to-cli");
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

  /** vc itself is going down: nothing can be resumed from this page any more. */
  private final = false;

  /**
   * Tabs show Stopped. `final`: vc is going down too. Without it only Claude Code stopped,
   * and the page can offer to resume the session.
   */
  stop(final = false): void {
    if (final) this.final = true;
    if (this.stopped && !this.handover) {
      if (final) this.broadcast({ type: "server-stopped", resumable: false });
      return;
    }
    this.stopped = true;
    this.cards.cancelAll("The app stopped.");
    this.screens.cancel("stopped");
    this.broadcast({ type: "server-stopped", resumable: this.resumable });
  }
}

/** Tool results now reach every tab and the snapshot, so they get the same cap as other input. */
function capResult(chunk: StreamChunk): StreamChunk {
  if (chunk.type !== EventType.TOOL_CALL_RESULT) return chunk;
  const content = (chunk as { content?: unknown }).content;
  if (typeof content !== "string" || content.length <= CAPS.value) return chunk;
  return { ...chunk, content: content.slice(0, CAPS.value) + "…" } as StreamChunk;
}
