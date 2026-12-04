import { describe, expect, it } from "vitest";
import { AskerIndex, callToolUseId } from "../../../src/server/agent/askers.js";
import { SubagentTracker } from "../../../src/server/agent/subagents.js";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

describe("AskerIndex: who made a vc tool call (D0, D4)", () => {
  it("reads claudecode/toolUseId from the handler's extra", () => {
    expect(callToolUseId({ _meta: { "claudecode/toolUseId": "toolu_1" } })).toBe("toolu_1");
    expect(callToolUseId({})).toBeUndefined();
    expect(callToolUseId(undefined)).toBeUndefined();
  });

  it("stream first: a call recorded before the handler asks is found at once", async () => {
    const idx = new AskerIndex();
    idx.record("toolu_1", "task-a");
    expect(await idx.taskFor("toolu_1")).toBe("task-a");
  });

  it("handler first: it waits for the stream or canUseTool to name the call", async () => {
    const idx = new AskerIndex();
    const p = idx.taskFor("toolu_2", 1000);
    idx.record("toolu_2", "task-b");
    expect(await p).toBe("task-b");
  });

  it("nobody names the call within the wait: main (null); no id is main at once", async () => {
    let fire: () => void = () => {};
    const idx = new AskerIndex(() => new Promise<void>((r) => (fire = r)));
    const p = idx.taskFor("toolu_3");
    fire();
    expect(await p).toBeNull();
    expect(await idx.taskFor(undefined)).toBeNull();
  });

  it("SubagentTracker reports each subagent tool call, from agent_id or once task_started ties its Agent call", () => {
    const calls: [string, string][] = [];
    const tr = new SubagentTracker(() => {}, () => 1, (c, t) => void calls.push([c, t]));
    const assistant = (parent: string, id: string, agentId?: string) =>
      ({ type: "assistant", parent_tool_use_id: parent, ...(agentId ? { agent_id: agentId } : {}), message: { content: [{ type: "tool_use", id, name: "mcp__vc__show_screen", input: {} }] } }) as unknown as SDKMessage;
    tr.handle(assistant("agent-call-1", "toolu_a", "task-1"));
    // No agent_id and no task_started yet: held until the task is known.
    tr.handle(assistant("agent-call-2", "toolu_b"));
    expect(calls).toEqual([["toolu_a", "task-1"]]);
    tr.handle({ type: "system", subtype: "task_started", task_id: "task-2", tool_use_id: "agent-call-2", subagent_type: "Explore", description: "x" } as unknown as SDKMessage);
    expect(calls).toEqual([
      ["toolu_a", "task-1"],
      ["toolu_b", "task-2"],
    ]);
  });
});
