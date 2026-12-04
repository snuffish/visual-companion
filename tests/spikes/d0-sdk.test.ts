// Phase D spike D0 (docs/plans/implementation_plan-vc-phase-d.md): what the installed Agent SDK lets vc
// do with subagents. The real `query()` runs against fake-cli.mjs, a stand-in for Claude Code that
// speaks the SDK's stdin/stdout control protocol, so no model, network or token is involved.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSdkMcpServer, query, tool, type Options, type Query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

const FAKE_CLI = fileURLToPath(new URL("./fake-cli.mjs", import.meta.url));

describe("D0 spikes against the Agent SDK", () => {
  it("1. a subagent's show_screen call: canUseTool gets agentID and toolUseID; the handler gets only claudecode/toolUseId", async () => {
    const log = join(mkdtempSync(join(tmpdir(), "vc-d0-")), "cli.log");
    let perm: { agentID?: string; toolUseID: string } | null = null;
    let meta: Record<string, unknown> | null = null;
    const vc = createSdkMcpServer({
      name: "vc",
      version: "0",
      tools: [
        tool("show_screen", "spike", { file: z.string(), html: z.string() }, async (_args, extra) => {
          meta = ((extra as { _meta?: Record<string, unknown> })._meta ?? null);
          return { content: [{ type: "text", text: "ok" }] };
        }),
      ],
    });
    let release = () => {};
    const done = new Promise<void>((r) => (release = r));
    async function* input(): AsyncGenerator<SDKUserMessage> {
      yield { type: "user", message: { role: "user", content: "go" }, parent_tool_use_id: null };
      await done;
    }
    const options: Options = {
      pathToClaudeCodeExecutable: FAKE_CLI,
      env: { ...process.env, SPIKE_LOG: log },
      mcpServers: { vc },
      perTaskStopAffordance: true,
      canUseTool: async (_name, input, opts) => {
        perm = { agentID: opts.agentID, toolUseID: opts.toolUseID };
        return { behavior: "allow", updatedInput: input };
      },
    };
    const q = query({ prompt: input(), options });
    let toolCallAgent: string | undefined;
    try {
      for await (const m of q) {
        if (m.type === "assistant" && m.agent_id) toolCallAgent = m.agent_id;
        if (m.type === "result") {
          // Spike 2: stopTask is a control request of its own, beside interrupt.
          await q.stopTask("task-a1");
          break;
        }
      }
    } finally {
      release();
      q.close();
    }
    expect(perm).toEqual({ agentID: "task-a1", toolUseID: "tu-1" });
    expect(meta).toEqual({ "claudecode/toolUseId": "tu-1" });
    // The subagent's own messages carry agent_id = its task_id, so tool_use id → subagent also comes from the stream.
    expect(toolCallAgent).toBe("task-a1");
    const lines = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { request?: { subtype?: string; task_id?: string } });
    expect(lines.some((l) => l.request?.subtype === "stop_task" && l.request.task_id === "task-a1")).toBe(true);
    expect(lines.some((l) => l.request?.subtype === "interrupt")).toBe(false);
  });

  it("2. Query has stopTask(taskId) and backgroundTasks(toolUseId); Options has perTaskStopAffordance", () => {
    expectTypeOf<Query["stopTask"]>().parameters.toEqualTypeOf<[taskId: string]>();
    expectTypeOf<Query["backgroundTasks"]>().parameters.toEqualTypeOf<[toolUseId?: string]>();
    expectTypeOf<Options["perTaskStopAffordance"]>().toEqualTypeOf<boolean | undefined>();
  });

  it("3. a host message has no subagent address: SDKUserMessage goes to the main thread only", () => {
    // parent_tool_use_id answers a tool call. agent_id is on the type, but documented as the subagent
    // that *produced* the message (output messages share the type); no field names a recipient.
    type Addressed = Extract<keyof SDKUserMessage, "task_id" | "to" | "recipient" | "target_agent_id">;
    expectTypeOf<Addressed>().toBeNever();
    expectTypeOf<SDKUserMessage["agent_id"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<SDKUserMessage["priority"]>().toEqualTypeOf<"now" | "next" | "later" | undefined>();
  });
});
