import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { SUBAGENT_STEPS, type SubagentInfo, type SubagentStatus, type SubagentStep } from "../../shared/protocol.js";

/** Characters kept of one text step, a prompt, a summary or a result. */
const TEXT_CAP = 4000;
/** Characters kept of a tool call's detail line. */
const DETAIL_CAP = 300;
/** Steps held for a parent tool call whose task_started has not arrived yet. */
const EARLY_CAP = 50;

const cap = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

/** Command, path or short input summary of a tool call, as the chat's tool lines show it. */
function toolDetail(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  for (const k of ["command", "file_path", "notebook_path", "url", "pattern", "description", "query"]) {
    if (typeof o[k] === "string") return cap(o[k] as string, DETAIL_CAP);
  }
  return cap(JSON.stringify(input), DETAIL_CAP);
}

/** The text of a tool_result's content: a string, or its text blocks joined. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (b && typeof b === "object" && (b as { type?: unknown }).type === "text" ? String((b as { text?: unknown }).text ?? "") : "")).join("\n");
}

type Block = { type?: string; id?: string; name?: string; input?: unknown; text?: string; tool_use_id?: string; is_error?: boolean; content?: unknown };

const blocks = (content: unknown): Block[] => (Array.isArray(content) ? (content as Block[]) : []);

/** True for a task that is a subagent, not a shell, monitor, workflow or MCP task. */
function isAgentTask(m: { task_type?: string; subagent_type?: string }): boolean {
  return Boolean(m.subagent_type) || (typeof m.task_type === "string" && m.task_type.endsWith("_agent"));
}

function endStatus(s: string | undefined): SubagentStatus | null {
  if (s === "completed") return "completed";
  if (s === "failed") return "failed";
  if (s === "stopped" || s === "killed") return "stopped";
  return null;
}

/**
 * Follows the session's subagents from the SDK stream: task_started / task_progress / task_updated /
 * task_notification for their state, and the messages with `parent_tool_use_id` for what they do.
 * `onChange` gets each subagent that changed, as a fresh copy.
 */
export class SubagentTracker {
  private byId = new Map<string, SubagentInfo>();
  /** Agent tool_use id → task id. */
  private byToolUse = new Map<string, string>();
  /** Steps of a parent tool call that arrived before its task_started. */
  private early = new Map<string, SubagentStep[]>();
  /** Tool calls a subagent made before its task_started told us its task id, by its Agent call. */
  private earlyCalls = new Map<string, string[]>();
  /** The `name` the main thread gave each Agent call, by its tool_use id (SendMessage reaches it by that name). */
  private names = new Map<string, string>();

  constructor(
    private onChange: (s: SubagentInfo) => void,
    private now: () => number = Date.now,
    /** A subagent made the tool call `toolUseId` (the inbox's asker, D4). */
    private onCall: (toolUseId: string, taskId: string) => void = () => {},
  ) {}

  list(): SubagentInfo[] {
    return [...this.byId.values()].map(copy);
  }

  /** Claude Code stopped: nothing it ran is still running. */
  stopAll(): void {
    for (const s of this.byId.values()) {
      if (s.status !== "running") continue;
      this.end(s, "stopped");
      this.onChange(copy(s));
    }
  }

  handle(msg: SDKMessage): void {
    if (msg.type === "system") return this.onSystem(msg as SDKMessage & { subtype: string });
    if (msg.type !== "assistant" && msg.type !== "user") return;
    const parent = (msg as { parent_tool_use_id?: string | null }).parent_tool_use_id;
    const content = (msg as { message?: { content?: unknown } }).message?.content;
    if (!parent) {
      if (msg.type === "user") this.onMainResults(content);
      else this.onMainCalls(content);
      return;
    }
    if (msg.type === "assistant") {
      const agentId = (msg as { agent_id?: string }).agent_id;
      for (const b of blocks(content)) if (b.type === "tool_use" && b.id) this.noteCall(parent, b.id, agentId);
      for (const b of blocks(content)) {
        if (b.type === "tool_use" && b.id) this.addStep(parent, { kind: "tool", id: b.id, name: b.name ?? "tool", detail: toolDetail(b.input), status: "running" });
        else if (b.type === "text" && b.text?.trim()) this.addStep(parent, { kind: "text", text: cap(b.text.trim(), TEXT_CAP) });
      }
    } else {
      for (const b of blocks(content)) if (b.type === "tool_result" && b.tool_use_id) this.settleStep(parent, b.tool_use_id, b.is_error ? "error" : "done");
    }
  }

  /** Who made a tool call: the message's own `agent_id`, else the task its Agent call started (maybe later). */
  private noteCall(parent: string, toolUseId: string, agentId: string | undefined): void {
    const taskId = agentId || this.byToolUse.get(parent);
    if (taskId) return this.onCall(toolUseId, taskId);
    const list = this.earlyCalls.get(parent) ?? [];
    if (list.length < EARLY_CAP) list.push(toolUseId);
    this.earlyCalls.set(parent, list);
  }

  private onSystem(m: SDKMessage & { subtype: string }): void {
    const t = m as unknown as Record<string, unknown> & {
      task_id?: string;
      tool_use_id?: string;
      task_type?: string;
      subagent_type?: string;
      ambient?: boolean;
    };
    if (!t.task_id) return;
    if (m.subtype === "task_started") {
      if (t.ambient || !isAgentTask(t)) return;
      const existing = this.byId.get(t.task_id);
      const s: SubagentInfo = existing ?? {
        id: t.task_id,
        toolUseId: t.tool_use_id ?? null,
        parentId: null,
        description: "",
        agentType: null,
        prompt: null,
        status: "running",
        background: false,
        startedAt: this.now(),
        endedAt: null,
        tokens: null,
        toolUses: 0,
        summary: null,
        result: null,
        steps: [],
        droppedSteps: 0,
      };
      s.description = String(t.description ?? s.description);
      s.agentType = t.subagent_type ?? s.agentType;
      if (typeof t.prompt === "string") s.prompt = cap(t.prompt, TEXT_CAP);
      s.background = t.is_backgrounded === true;
      s.parentId = typeof t.parent_task_id === "string" ? t.parent_task_id : s.parentId;
      s.status = "running";
      s.endedAt = null;
      this.byId.set(s.id, s);
      if (t.tool_use_id) {
        s.toolUseId = t.tool_use_id;
        const name = this.names.get(t.tool_use_id);
        if (name) s.name = name;
        this.byToolUse.set(t.tool_use_id, s.id);
        const early = this.early.get(t.tool_use_id);
        this.early.delete(t.tool_use_id);
        for (const st of early ?? []) push(s, st);
        for (const call of this.earlyCalls.get(t.tool_use_id) ?? []) this.onCall(call, s.id);
        this.earlyCalls.delete(t.tool_use_id);
      }
      return this.onChange(copy(s));
    }
    const s = this.byId.get(t.task_id);
    if (!s) return;
    if (m.subtype === "task_progress") {
      const u = t.usage as { total_tokens?: number; tool_uses?: number } | undefined;
      if (typeof u?.total_tokens === "number") s.tokens = u.total_tokens;
      if (typeof u?.tool_uses === "number") s.toolUses = u.tool_uses;
      if (typeof t.summary === "string" && t.summary) s.summary = cap(t.summary, TEXT_CAP);
    } else if (m.subtype === "task_updated") {
      const p = (t.patch ?? {}) as { status?: string; description?: string; error?: string; is_backgrounded?: boolean };
      if (typeof p.description === "string") s.description = p.description;
      if (typeof p.is_backgrounded === "boolean") s.background = p.is_backgrounded;
      if (p.error) s.summary = cap(p.error, TEXT_CAP);
      const end = endStatus(p.status);
      if (end) this.end(s, end);
    } else if (m.subtype === "task_notification") {
      const u = t.usage as { total_tokens?: number; tool_uses?: number } | undefined;
      if (typeof u?.total_tokens === "number") s.tokens = u.total_tokens;
      if (typeof u?.tool_uses === "number") s.toolUses = u.tool_uses;
      if (typeof t.summary === "string" && t.summary) s.summary = cap(t.summary, TEXT_CAP);
      this.end(s, endStatus(t.status as string) ?? "completed");
    } else return;
    this.onChange(copy(s));
  }

  /** The first end sets the time; a later event for the same end may still correct the status. */
  private end(s: SubagentInfo, status: SubagentStatus): void {
    s.endedAt ??= this.now();
    s.status = status;
    for (const st of s.steps) if (st.kind === "tool" && st.status === "running") st.status = status === "completed" ? "done" : "error";
  }

  /** The main thread's Agent calls: the `name` it gave the subagent, kept for task_started (or set now). */
  private onMainCalls(content: unknown): void {
    for (const b of blocks(content)) {
      if (b.type !== "tool_use" || !b.id || (b.name !== "Agent" && b.name !== "Task")) continue;
      const name = (b.input as { name?: unknown } | undefined)?.name;
      if (typeof name !== "string" || !name.trim()) continue;
      this.names.set(b.id, cap(name.trim(), 100));
      const s = this.byId.get(this.byToolUse.get(b.id) ?? "");
      if (s && s.name !== this.names.get(b.id)) {
        s.name = this.names.get(b.id)!;
        this.onChange(copy(s));
      }
    }
  }

  /** The main thread got an Agent tool's result: a foreground subagent's answer, and its end. */
  private onMainResults(content: unknown): void {
    for (const b of blocks(content)) {
      if (b.type !== "tool_result" || !b.tool_use_id) continue;
      const id = this.byToolUse.get(b.tool_use_id);
      const s = id ? this.byId.get(id) : undefined;
      if (!s || s.background) continue;
      s.result = cap(resultText(b.content).trim(), TEXT_CAP) || null;
      if (s.status === "running") this.end(s, b.is_error ? "failed" : "completed");
      this.onChange(copy(s));
    }
  }

  private addStep(parent: string, step: SubagentStep): void {
    const id = this.byToolUse.get(parent);
    const s = id ? this.byId.get(id) : undefined;
    if (!s) {
      const list = this.early.get(parent) ?? [];
      if (list.length < EARLY_CAP) list.push(step);
      this.early.set(parent, list);
      return;
    }
    push(s, step);
    if (step.kind === "tool") s.toolUses = Math.max(s.toolUses, s.steps.filter((x) => x.kind === "tool").length);
    this.onChange(copy(s));
  }

  private settleStep(parent: string, toolUseId: string, status: "done" | "error"): void {
    const id = this.byToolUse.get(parent);
    const s = id ? this.byId.get(id) : undefined;
    const steps = s?.steps ?? this.early.get(parent) ?? [];
    const step = steps.find((x) => x.kind === "tool" && x.id === toolUseId);
    if (!step || step.kind !== "tool") return;
    step.status = status;
    if (s) this.onChange(copy(s));
  }
}

function push(s: SubagentInfo, step: SubagentStep): void {
  s.steps.push(step);
  if (s.steps.length > SUBAGENT_STEPS) {
    const over = s.steps.length - SUBAGENT_STEPS;
    s.steps.splice(0, over);
    s.droppedSteps += over;
  }
}

function copy(s: SubagentInfo): SubagentInfo {
  return { ...s, steps: s.steps.map((x) => ({ ...x })) };
}
