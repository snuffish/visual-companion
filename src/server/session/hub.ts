import { randomUUID } from "node:crypto";
import { EventType, type StreamChunk, type UIMessage } from "@tanstack/ai";
import type { SyncHookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import { realClock, type Clock } from "../cli/lifecycle.js";
import { CardBroker } from "../agent/permissions.js";
import { type SessionSettings, type AuthState, type ClientMsg, type Handover, type ImageInput, type ServerMsg, type SessionContext, type SlashCommandInfo, type SubagentInfo } from "../../shared/protocol.js";
import { Transcript } from "../agent/transcript.js";
import { ScreenBroker } from "../screens/show-screen.js";
import type { FoundScreens } from "../screens/screen-log.js";
import { headSha } from "../util/git.js";
import { ContractStore } from "../decisions/contract.js";
import type { EditInput } from "../agent/agent.js";
import type { HubCore } from "./hub-core.js";
import { ScreenController } from "./screen-controller.js";
import { SettingsController } from "./settings-controller.js";
import { handoverFor, HISTORY_TYPES, RECORD_TYPES, SessionSwitcher } from "./session-switcher.js";
import { writeHandback } from "./handback.js";
import { RecordsView } from "./records-view.js";
import { ChatController } from "./chat-controller.js";
import { LiveController } from "./live-controller.js";
import { SurfaceController } from "../surfaces/surface-controller.js";
import { SubagentController } from "./subagent-controller.js";
import { Tabs } from "./tabs.js";
import { AgentStatus } from "./agent-status.js";
import type { AgentLike, Client, HubOptions, UsageUpdate } from "./hub-types.js";

export type { AgentLike, Client, HubOptions, SessionControl, SwitchTarget, UsageUpdate } from "./hub-types.js";

export { DISCONNECT_GRACE_MS } from "./tabs.js";
export { TOKEN_REJECTED, TOKEN_REJECTED_NOTICE } from "./chat-controller.js";

/**
 * The app session: browser tabs, chat log, cards, the current screen and the agent.
 * Every tab sees the same state; the first answer to a card wins.
 */
export class Hub {
  readonly cards: CardBroker;
  readonly screens: ScreenBroker;
  readonly contracts: ContractStore;
  private tabs: Tabs;
  /** Changes on a session switch, so every tab starts a fresh chat. */
  threadId: string;
  private transcript = new Transcript();
  /** Replaced on a session switch. */
  private status: AgentStatus;
  private busy = false;
  private handover: Handover | null = null;
  /** True from the start of Back: Claude Code's exit then must not print the resume hint, the hand-over message does. */
  private handingOver = false;
  private stopped = false;

  /** Back is closing Claude Code, or already did; its exit is no stop to print a resume line for. */
  get isHandingOver(): boolean {
    return this.handingOver;
  }

  /** Claude Code stopped or the app is stopping: no screen can be answered until a resume. */
  get isStopped(): boolean {
    return this.stopped;
  }
  private agent: AgentLike | null = null;
  private clock: Clock;
  private screenCtl: ScreenController;
  /** Switcher values in effect; they carry over to the next session (rewind, fork, new, resume). */
  private settings: SettingsController;
  private switcher: SessionSwitcher;
  private chat: ChatController;
  /** The Live pane's app (open_live, or a URL the user typed). */
  readonly live: LiveController;
  /** A2UI surfaces (show_surface, experimental). */
  readonly surfaces: SurfaceController;
  /** The Decisions tab and the chip's "supersedes NNNN". */
  readonly records: RecordsView;
  /** The subagent viewer's Stop and note (D5). */
  private subagentCtl: SubagentController;

  constructor(private opts: HubOptions) {
    this.clock = opts.clock ?? realClock;
    this.threadId = opts.threadId ?? randomUUID();
    this.status = new AgentStatus((m) => this.broadcast(m));
    this.tabs = new Tabs(this.clock, {
      graceMs: opts.graceMs,
      onChanged: (n) => this.opts.onClientsChanged?.(n),
      // Last tab gone for the grace period: deny approvals and cancel the screen.
      onLost: () => {
        this.cards.cancelAll("The browser tab was closed before the user answered.");
        this.screens.cancel("tab-lost");
      },
    });
    this.cards = new CardBroker({
      onCard: (card) => this.broadcast({ type: "card", card }),
      onClosed: (id) => this.broadcast({ type: "card-closed", id }),
    });
    this.screens = new ScreenBroker(opts.files, {
      onScreen: (screen) => this.broadcast({ type: "screen", screen }),
      onClosed: (id, status, outcome) => this.broadcast({ type: "screen-closed", id, status, outcome }),
    }, opts.screenUrl, undefined, () => (this.opts.headSha ?? headSha)(this.opts.context.cwd));
    this.contracts = new ContractStore(opts.files, (contract) => {
      this.broadcast({ type: "contract", contract });
      // An approved build not saved yet: find the repository once, so the chip can say what a save supersedes.
      if (contract?.state === "approved" && !contract.recorded && !this.records.hasRoot()) this.refreshRecordsRoot();
    });
    const core: HubCore = {
      opts: this.opts,
      clock: this.clock,
      agent: () => this.agent,
      busy: () => this.busy,
      stopped: () => this.stopped,
      broadcast: (m) => this.broadcast(m),
      rehello: () => this.broadcast(this.hello()),
      notice: (t) => this.notice(t),
      submit: (t, runId, images) => this.submit(t, runId, images),
      usageModel: () => this.status.usage.model,
      transcript: () => this.transcript,
      broadcastSnapshot: () => this.broadcastSnapshot(),
      setBusy: (b) => this.setBusy(b),
      setAuth: (a, error) => this.setAuth(a, error),
      threadId: () => this.threadId,
    };
    this.screenCtl = new ScreenController(core, this.screens, this.contracts, this.cards);
    this.settings = new SettingsController(core, opts.settings);
    this.switcher = new SessionSwitcher(core, this.screens);
    this.chat = new ChatController(core);
    this.live = new LiveController(core);
    this.surfaces = new SurfaceController(core);
    this.records = new RecordsView(core);
    this.subagentCtl = new SubagentController(core, (id) => this.status.subagent(id));
    this.contracts.supersedeHint = (c) => this.records.supersedes(c);
  }

  /** Finds the session folder's repository for the records view, then refreshes the chip. */
  private refreshRecordsRoot(): void {
    this.records.refreshRoot().then(
      () => {
        const status = this.contracts.status();
        if (status?.supersedes) this.broadcast({ type: "contract", contract: status });
      },
      () => undefined,
    );
  }

  /** The agent's Stop hook: the contract reminder, only while a tab is open to compare in. */
  onStop(input: { stop_hook_active?: boolean }): { decision?: "block"; reason?: string } {
    return this.contracts.stopCheck(input, this.tabs.size > 0);
  }

  setLineage(ids: Iterable<string>): void {
    this.screenCtl.setLineage(ids);
  }

  /** The mixed-pick gate on project edits (ScreenController.onBeforeEdit). */
  onBeforeEdit(input: EditInput): SyncHookJSONOutput {
    return this.screenCtl.onBeforeEdit(input);
  }

  get context(): SessionContext {
    return this.opts.context;
  }

  broadcast(msg: ServerMsg): void {
    this.tabs.broadcast(msg);
  }

  /** A tab connected: it gets everything still pending. */
  connect(client: Client): void {
    this.tabs.connect(client, this.hello());
  }

  disconnect(client: Client): void {
    this.tabs.disconnect(client);
  }

  private hello(): ServerMsg {
    return {
      type: "hello",
      context: this.opts.context,
      ...this.status.hello(),
      threadId: this.threadId,
      messages: this.transcript.snapshot(),
      cards: this.cards.cards(),
      openScreens: this.screens.openScreens(),
      busy: this.busy,
      handover: this.handover,
      stopped: this.stopped,
      screens: this.screens.history(),
      contract: this.contracts.status(),
      resumable: this.resumable,
      settings: this.sessionSettings(),
      live: this.live.current(),
      surfaces: this.surfaces.all(),
    };
  }

  /** The switcher's values in effect: main starts the next session with them. */
  sessionSettings(): SessionSettings {
    return this.settings.current();
  }

  /** Stopped with vc still running and a session to go back to: the pane offers Resume. */
  get resumable(): boolean {
    return this.stopped && !this.final && !this.handover && Boolean(this.opts.onSwitch) && Boolean(this.agent?.sessionId ?? this.opts.context.sessionId);
  }

  /**
   * Leaves the current session for another: open cards are denied, a waiting screen is cancelled,
   * and every tab gets a hello with a new thread id and the new session's history.
   * The caller has already stopped the old agent; it attaches the new one when it is ready.
   */
  reset(context: SessionContext, history: UIMessage[] = []): void {
    this.cards.cancelAll("The user switched to another session.");
    this.screens.cancel("switch");
    this.switcher.clear();
    this.opts.files.inherited = [];
    this.screenCtl.setLineage([]);
    this.switcher.useSession(context.sessionId);
    this.contracts.clear();
    this.surfaces.clear();
    this.agent = null;
    this.opts.context = context;
    this.threadId = randomUUID();
    this.transcript = new Transcript(history);
    this.status = new AgentStatus((m) => this.broadcast(m));
    this.stopped = false;
    if (this.busy) {
      this.busy = false;
      this.opts.onBusyChanged?.(false);
    }
    this.records.forgetRoot();
    this.broadcast(this.hello());
  }

  /** History and switching are wired after construction: they need the agent launcher in main. */
  configure(extra: Pick<HubOptions, "history" | "onSwitch" | "diffScreens" | "frameCss" | "cropScreen">): void {
    Object.assign(this.opts, extra);
  }

  attachAgent(agent: AgentLike): void {
    this.agent = agent;
    void this.settings.loadModels(agent).catch(() => undefined);
  }

  /** `error`: why Claude Code did not start, with "failed"; every tab's connecting overlay shows it. */
  setAuth(auth: AuthState, error?: string): void {
    this.status.setAuth(auth, error);
  }

  setContext(patch: Partial<SessionContext>): void {
    Object.assign(this.opts.context, patch);
    if ("sessionId" in patch) this.switcher.useSession(patch.sessionId ?? null);
    this.broadcast({ type: "context", context: this.opts.context });
  }

  /** This run goes on from `from` (SessionSwitcher.continueFrom). */
  continueFrom(from: string): void {
    this.switcher.continueFrom(from);
  }

  setBusy(busy: boolean): void {
    if (this.busy === busy) return;
    this.busy = busy;
    this.opts.onBusyChanged?.(busy);
    this.broadcast({ type: "busy", busy });
  }

  /** Brings back the screens an earlier vc run showed (ScreenController.restore). */
  restoreScreens(found: FoundScreens): void {
    this.screenCtl.restore(found);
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

  /** A subagent changed. One that ended takes its open screens with it: their answer would have nowhere to go. */
  updateSubagent(subagent: SubagentInfo): void {
    this.status.updateSubagent(subagent);
    if (subagent.status !== "running") this.screens.cancel("subagent-ended", { only: (a) => a.kind === "subagent" && a.id === subagent.id });
  }

  /** The subagent's description, for the inbox's asker tag; null when the tracker has not seen it. */
  subagentLabel(taskId: string): string | null {
    return this.status.subagent(taskId)?.description || null;
  }

  setCommands(commands: SlashCommandInfo[]): void {
    this.status.setCommands(commands);
  }

  updateUsage(update: UsageUpdate): void {
    this.status.updateUsage(update);
  }

  /** The user's message, as a turn (ChatController.submit). */
  submit(text: string, runId?: string, images: ImageInput[] = []): void {
    this.chat.submit(text, runId, images);
  }

  /** One AG-UI chunk from the agent (ChatController.onChunk). */
  onAgentChunk(chunk: StreamChunk): void {
    this.chat.onChunk(chunk);
  }

  handle(client: Client, raw: unknown): void {
    const msg = raw as ClientMsg;
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;
    if (this.handover) return client.send({ type: "error", message: "This session has stopped." });
    if (HISTORY_TYPES.has(msg.type)) return void this.switcher.answer(client, msg);
    if (RECORD_TYPES.has(msg.type)) return void this.records.answer(client, msg);
    if (this.stopped) return client.send({ type: "error", message: "This session has stopped." });
    switch (msg.type) {
      case "send":
        return this.chat.send(client, msg);
      case "answer": {
        const error = this.cards.answerFromTab(msg.id, msg.answer);
        return error ? client.send({ type: "error", message: error }) : undefined;
      }
      case "screen-submit":
      case "screen-event":
      case "diff-screens":
      case "save-decision":
      case "export-session":
      case "compare-submit":
        return this.screenCtl.handle(client, msg);
      case "bash":
        return this.chat.bash(client, msg);
      case "rewind":
        void this.switcher.rewind(client, msg.messageId);
        return;
      case "set-model":
      case "set-mode":
      case "set-effort":
        void this.settings.change(client, msg);
        return;
      case "interrupt":
        if (this.chat.abortBash()) return;
        if (!this.agent || !this.busy) return;
        this.cards.cancelAll("The user stopped the turn.");
        // A screen no tool call waits for (wait: false, or brought back) is not part of the turn. A subagent's
        // screens close when the tracker reports it ended (a background one goes on); `vc show`'s is another session's.
        this.screens.cancel("interrupt", { keepDetached: true, only: (a) => a.kind === "main" });
        void this.agent.interrupt();
        return;
      case "back-to-cli":
        void this.backToCli();
        return;
      case "open-live":
      case "close-live":
      case "live-submit":
      case "live-why":
        return this.live.handle(client, msg);
      case "surface-action":
      case "close-surface":
        return this.surfaces.handle(client, msg);
      case "stop-subagent":
      case "subagent-note":
        return this.subagentCtl.handle(client, msg);
    }
  }

  /**
   * Deny and cancel what is pending, interrupt the turn, then hand over to where vc was started: the
   * terminal, or the Claude desktop app, whose link is opened only after Claude Code has closed, since
   * the app will not import a session another process is still writing. vc ran a copy of a session
   * (`vc --fork`): by default Back returns to that original session, with a hand-back note of what the copy decided.
   */
  async backToCli(): Promise<Handover> {
    if (this.handover) return this.handover;
    this.handingOver = true;
    const denied = this.cards.cancelAll("The user went back before answering.");
    const cancelled = this.screens.cancel("back-to-cli");
    if (this.agent) await this.agent.interrupt();
    this.agent?.close();
    const agentSession = this.agent?.sessionId ?? null;
    const app = this.opts.originApp;
    const base = { backTo: this.opts.backTo, originAppUrl: app && app.sessionId === this.opts.context.origin ? app.url : null };
    let handover = handoverFor(this.opts.context, agentSession, this.opts.files.resultPath, base);
    if (handover.copyId) {
      try {
        const handback = writeHandback({
          originalId: handover.sessionId,
          copyId: handover.copyId,
          dir: this.opts.files.dir,
          resultPath: this.opts.files.resultPath,
          screens: [...new Set(this.screens.history().map((s) => s.file))],
          contracts: this.contracts.all(),
          lastReply: this.transcript.lastAssistantText(),
        });
        handover = handoverFor(this.opts.context, agentSession, this.opts.files.resultPath, { ...base, handback });
      } catch {
        // The hand-over still goes to the original; only the note is missing.
      }
    }
    this.handover = handover;
    if (handover.returnTo === "desktop" && handover.appUrl && this.opts.openApp) {
      handover.openedApp = await this.opts.openApp(handover.appUrl).catch(() => false);
    }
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
