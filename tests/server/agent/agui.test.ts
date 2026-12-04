import { describe, expect, it } from "vitest";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { StreamProcessor, type StreamChunk } from "@tanstack/ai";
import { translateSdkStream, type AgentSdkMessage } from "@tanstack/ai-claude-code";
import { toAgentSdk } from "../../../src/server/agent/agui.js";

async function* from<T>(items: T[]): AsyncIterable<T> {
  for (const i of items) yield i;
}

async function collect(msgs: unknown[], runId = "run-1"): Promise<StreamChunk[]> {
  let n = 0;
  const out: StreamChunk[] = [];
  for await (const c of translateSdkStream(from(msgs as AgentSdkMessage[]), {
    model: "claude",
    runId,
    threadId: "thread-1",
    genId: () => `gen-${++n}`,
  })) out.push(c as StreamChunk);
  return out;
}

const init = { type: "system", subtype: "init", session_id: "s1", model: "m", tools: [] };
const partial = (event: unknown) => ({ type: "stream_event", event, parent_tool_use_id: null });
const assistant = (content: unknown[], id = "msg-1") => ({
  type: "assistant",
  message: { id, content },
  parent_tool_use_id: null,
});
const result = (subtype = "success") => ({ type: "result", subtype });

const streamedTurn = [
  init,
  partial({ type: "message_start", message: { id: "msg-1" } }),
  partial({ type: "content_block_start", index: 0, content_block: { type: "text" } }),
  partial({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hel" } }),
  partial({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "lo" } }),
  partial({ type: "content_block_stop", index: 0 }),
  assistant([{ type: "text", text: "Hello" }]),
  result(),
];

describe("translateSdkStream (spike)", () => {
  it("brackets a turn with RUN_STARTED and RUN_FINISHED and carries the client runId", async () => {
    const chunks = await collect(streamedTurn, "client-run");
    expect(chunks[0]).toMatchObject({ type: "RUN_STARTED", runId: "client-run", threadId: "thread-1" });
    expect(chunks.at(-1)).toMatchObject({ type: "RUN_FINISHED", runId: "client-run" });
  });

  it("streams tokens and does not double the text when the complete message follows", async () => {
    const chunks = await collect(streamedTurn);
    const deltas = chunks.filter((c) => c.type === "TEXT_MESSAGE_CONTENT").map((c) => (c as { delta: string }).delta);
    expect(deltas).toEqual(["Hel", "lo"]);
    expect(chunks.filter((c) => c.type === "TEXT_MESSAGE_START")).toHaveLength(1);
  });

  it("pairs every tool call with a result, synthesising one when the turn errors", async () => {
    const chunks = await collect([
      init,
      assistant([{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }]),
      result("error_during_execution"),
    ]);
    expect(chunks.some((c) => c.type === "TOOL_CALL_RESULT")).toBe(true);
    expect(chunks.at(-1)).toMatchObject({ type: "RUN_ERROR", code: "error_during_execution" });
  });

  it("needs the toAgentSdk cast: SDKMessage is wider than the translator's subset", () => {
    const sdk = { type: "result", subtype: "success" } as SDKMessage;
    expect(toAgentSdk(sdk)).toBe(sdk);
  });
});

describe("StreamProcessor as a server transcript (spike)", () => {
  it("builds assistant text and a tool part, and snapshots plain JSON", async () => {
    const proc = new StreamProcessor();
    proc.addUserMessage("hi", "u1");
    proc.prepareAssistantMessage();
    const chunks = await collect([
      init,
      assistant([
        { type: "text", text: "Looking" },
        { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } },
      ]),
      { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "a\nb" }] }, parent_tool_use_id: null },
      result(),
    ]);
    for (const c of chunks) proc.processChunk(c);
    const msgs = JSON.parse(JSON.stringify(proc.getMessages()));
    expect(msgs[0]).toMatchObject({ id: "u1", role: "user" });
    const parts = msgs.flatMap((m: { parts: { type: string }[] }) => m.parts.map((p) => p.type));
    expect(parts).toContain("text");
    expect(parts).toContain("tool-call");
  });
});
