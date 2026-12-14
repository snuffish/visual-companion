import { EFFORT_LEVELS, PERMISSION_MODES, type ClientMsg, type EffortLevel, type ModelOption, type SessionSettings, type VcPermissionMode } from "../../shared/protocol.js";
import { AGENT_STOPPED, replyError, type HubCore } from "./hub-core.js";
import type { AgentLike, Client } from "./hub-types.js";

export type SettingsMsg = Extract<ClientMsg, { type: "set-model" | "set-mode" | "set-effort" }>;

/** The model, effort and permission-mode switcher. Values carry over to the next session. */
export class SettingsController {
  private settings: SessionSettings;

  constructor(
    private hub: HubCore,
    initial: { model?: string | null; effort?: EffortLevel | null; mode?: string | null } = {},
  ) {
    this.settings = { model: initial.model ?? null, effort: initial.effort ?? null, mode: initial.mode ?? null, models: [] };
  }

  /** The switcher's values in effect: main starts the next session with them. */
  current(): SessionSettings {
    return { ...this.settings, models: [...this.settings.models] };
  }

  private broadcast(): void {
    this.hub.broadcast({ type: "session-settings", settings: this.current() });
  }

  /** The SDK's model list, once per agent; an older CLI without it leaves the menu at Default. */
  async loadModels(agent: AgentLike): Promise<ModelOption[]> {
    if (!agent.control) return [];
    if (this.settings.models.length) return this.settings.models;
    const models = await agent.control.models();
    if (this.hub.agent() === agent) {
      this.settings = { ...this.settings, models };
      this.broadcast();
    }
    return models;
  }

  /** Effort levels the model takes; for Default, the default row's, else every level any model takes. */
  private effortsFor(model: string | null, models: ModelOption[]): EffortLevel[] {
    const current = this.hub.usageModel();
    const row =
      model !== null
        ? models.find((m) => m.value === model)
        : (models.find((m) => m.value === "default") ?? models.find((m) => current !== null && (m.value === current || m.resolvedModel === current)));
    if (row) return row.efforts;
    return EFFORT_LEVELS.filter((e) => models.some((m) => m.efforts.includes(e)));
  }

  /**
   * set-model, set-mode, set-effort: checked here, applied through the SDK, and broadcast as the value
   * in effect. A field changes only once the SDK took it, so when the SDK refuses there is nothing to
   * undo: every tab gets the values in effect back with the error. (Putting back a copy taken before the
   * await would also undo a change another call made meanwhile.)
   */
  async change(client: Client, msg: SettingsMsg): Promise<void> {
    const agent = this.hub.agent();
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
      this.broadcast();
    } catch (e) {
      this.broadcast();
      replyError(client, e);
    }
  }
}
