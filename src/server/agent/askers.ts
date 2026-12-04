/** Calls remembered; the oldest drop off past this. */
const MAX_CALLS = 2000;
/** How long a tool handler waits for its call to show up in the stream (the stream may lag the call). */
export const ASKER_WAIT_MS = 300;

/** The `claudecode/toolUseId` the CLI stamps on an in-process tool call's `_meta`, if any. */
export function callToolUseId(extra: unknown): string | undefined {
  const meta = (extra as { _meta?: Record<string, unknown> } | null | undefined)?._meta;
  const id = meta?.["claudecode/toolUseId"];
  return typeof id === "string" && id ? id : undefined;
}

/**
 * Which subagent made a tool call (D0): the handler only learns the call's tool_use id. Two sources
 * fill the index: the subagent's own assistant message (its `agent_id` and the `tool_use` block id,
 * through SubagentTracker), and `canUseTool`'s `agentID` for that `toolUseID` when it runs.
 * A call that is in neither is the main thread's.
 */
export class AskerIndex {
  private byCall = new Map<string, string>();
  private waiters = new Map<string, ((taskId: string) => void)[]>();

  constructor(private wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {}

  /** The tool call `toolUseId` was made inside the subagent `taskId`. */
  record(toolUseId: string, taskId: string): void {
    if (!toolUseId || !taskId) return;
    this.byCall.set(toolUseId, taskId);
    if (this.byCall.size > MAX_CALLS) this.byCall.delete(this.byCall.keys().next().value!);
    for (const w of this.waiters.get(toolUseId) ?? []) w(taskId);
    this.waiters.delete(toolUseId);
  }

  /** The task id of the subagent that made the call, or null for the main thread (or not known within `ms`). */
  async taskFor(toolUseId: string | undefined, ms = ASKER_WAIT_MS): Promise<string | null> {
    if (!toolUseId) return null;
    const known = this.byCall.get(toolUseId);
    if (known) return known;
    let done: (taskId: string | null) => void = () => {};
    const found = new Promise<string | null>((r) => (done = r));
    const list = this.waiters.get(toolUseId) ?? [];
    list.push(done);
    this.waiters.set(toolUseId, list);
    const r = await Promise.race([found, this.wait(ms).then(() => null)]);
    const left = (this.waiters.get(toolUseId) ?? []).filter((w) => w !== done);
    if (left.length) this.waiters.set(toolUseId, left);
    else this.waiters.delete(toolUseId);
    return r;
  }
}
