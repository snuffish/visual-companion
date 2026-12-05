import { EMPTY_USAGE, type AuthState, type ServerMsg, type SlashCommandInfo, type SubagentInfo, type UsageInfo } from "../../shared/protocol.js";
import type { UsageUpdate } from "./hub-types.js";

/** What the agent reports about the session (sign-in, usage, commands, subagents); reset per session. */
export class AgentStatus {
  auth: AuthState = "starting";
  /** Why Claude Code did not start; set only with auth "failed". */
  private authError: string | undefined;
  usage: UsageInfo = EMPTY_USAGE;
  private commands: SlashCommandInfo[] = [];
  /** This session's subagents by task id, in start order. */
  private subagents = new Map<string, SubagentInfo>();

  constructor(private broadcast: (msg: ServerMsg) => void) {}

  /** The hello's share. */
  hello(): { auth: AuthState; authError?: string; usage: UsageInfo; commands: SlashCommandInfo[]; subagents: SubagentInfo[] } {
    return {
      auth: this.auth,
      ...(this.authError ? { authError: this.authError } : {}),
      usage: this.usage,
      commands: this.commands,
      subagents: [...this.subagents.values()],
    };
  }

  /** `error` is kept only with "failed": the connecting overlay shows it. */
  setAuth(auth: AuthState, error?: string): void {
    this.auth = auth;
    this.authError = auth === "failed" ? error : undefined;
    this.broadcast({ type: "auth", auth, ...(this.authError ? { error: this.authError } : {}) });
  }

  /** A subagent started or changed: every tab gets the new entry. */
  updateSubagent(subagent: SubagentInfo): void {
    this.subagents.set(subagent.id, subagent);
    this.broadcast({ type: "subagent", subagent });
  }

  subagent(id: string): SubagentInfo | undefined {
    return this.subagents.get(id);
  }

  setCommands(commands: SlashCommandInfo[]): void {
    this.commands = commands;
    this.broadcast({ type: "commands", commands });
  }

  /** Merges a usage reading from the agent and sends the whole meter to every tab. */
  updateUsage(update: UsageUpdate): void {
    const u = this.usage;
    const rateLimits = update.rateLimit ? [...u.rateLimits.filter((r) => r.window !== update.rateLimit!.window), update.rateLimit] : u.rateLimits;
    this.usage = { ...u, ...update.fields, rateLimits };
    this.broadcast({ type: "usage", usage: this.usage });
  }
}
