#!/usr/bin/env node
// A stand-in for the Claude Code CLI in the D0 spike (tests/spikes/d0-sdk.test.ts). It speaks the SDK's
// stream-json control protocol on stdin/stdout and plays one subagent calling vc's MCP tool, the way
// Claude Code 2.1.336 does: a can_use_tool request with agent_id, then tools/call whose _meta carries
// only claudecode/toolUseId (CMa in the CLI stamps claudecode/agentId only for a few named servers).
// Every line the SDK writes is appended to $SPIKE_LOG.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = (o) => appendFileSync(process.env.SPIKE_LOG, JSON.stringify(o) + "\n");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
let n = 0;
const pending = new Map();
const request = (req) =>
  new Promise((resolve) => {
    const id = `cli-${++n}`;
    pending.set(id, resolve);
    out({ type: "control_request", request_id: id, request: req });
  });

const mcp = (message) => request({ subtype: "mcp_message", server_name: "vc", message });

async function play() {
  out({ type: "system", subtype: "init", session_id: "s1", tools: ["mcp__vc__show_screen"], mcp_servers: [{ name: "vc", status: "connected" }], model: "m", permissionMode: "default", cwd: process.cwd(), apiKeySource: "none", slash_commands: [], output_style: "default", uuid: "u0" });
  out({ type: "system", subtype: "task_started", task_id: "task-a1", tool_use_id: "agent-call-1", description: "Explore", session_id: "s1", uuid: "u1" });
  // The subagent's assistant message with its tool call: agent_id and parent_tool_use_id name the subagent.
  out({ type: "assistant", parent_tool_use_id: "agent-call-1", agent_id: "task-a1", session_id: "s1", uuid: "u2", message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "tu-1", name: "mcp__vc__show_screen", input: { file: "a.html", html: "<p>x</p>" } }] } });
  const perm = await request({ subtype: "can_use_tool", tool_name: "mcp__vc__show_screen", input: { file: "a.html", html: "<p>x</p>" }, tool_use_id: "tu-1", agent_id: "task-a1", permission_suggestions: [] });
  log({ perm });
  await mcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "0" } } });
  await mcp({ jsonrpc: "2.0", method: "notifications/initialized" });
  const call = await mcp({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "show_screen", arguments: { file: "a.html", html: "<p>x</p>" }, _meta: { "claudecode/toolUseId": "tu-1" } } });
  log({ call });
  out({ type: "result", subtype: "success", is_error: false, result: "done", session_id: "s1", uuid: "u3", duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] });
}

let started = false;
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  log(m);
  if (m.type === "control_response") {
    const id = m.response?.request_id;
    const r = pending.get(id);
    if (r) {
      pending.delete(id);
      r(m.response);
    }
    return;
  }
  if (m.type === "control_request") {
    out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: m.request?.subtype === "initialize" ? { commands: [], models: [], account: {} } : {} } });
    return;
  }
  if (m.type === "user" && !started) {
    started = true;
    void play();
  }
});
