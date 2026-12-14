import type { Options, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { StreamChunk } from "@tanstack/ai";
import { describe, expect, it, vi } from "vitest";
import { Agent, buildOptions, editTarget, EDIT_TOOLS, GATED_TOOLS, hasPluginCommands, insideProject, modelOptions, settingSourcesFor, type AgentConfig, type AgentEvents, type QueryFn } from "../../../src/server/agent/agent.js";
import { mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { ContractStore } from "../../../src/server/decisions/contract.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";
import { STRIPPED_CREDENTIALS, buildSdkEnv } from "../../../src/server/cli/env.js";
import { SHOW_SCREEN_TOOL } from "../../../src/server/agent/permissions.js";

function config(over: Partial<AgentConfig> = {}): AgentConfig {
  return {
    claudePath: "/bin/claude",
    env: buildSdkEnv({ ANTHROPIC_API_KEY: "sk-ant-api", ANTHROPIC_AUTH_TOKEN: "x", PATH: "/bin" }, "tok-" + "x".repeat(30)),
    cwd: "/work/repo-with-dash",
    forkOf: null,
    trusted: false,
    appendPrompt: "prompt",
    mcp: { type: "sdk", name: "vc", instance: {} } as unknown as AgentConfig["mcp"],
    canUseTool: async () => ({ behavior: "allow" }),
    threadId: "thread-1",
    ...over,
  };
}

/** Fake Query: replays `messages` after the first user message arrives. */
function fakeQuery(opts: { account?: Record<string, unknown>; messages?: SDKMessage[]; modeInEffect?: string; models?: unknown[]; refuse?: boolean }) {
  const calls: { options?: Options; inputs: SDKUserMessage[]; closed: boolean; interrupted: number; control: unknown[][] } = { inputs: [], closed: false, interrupted: 0, control: [] };
  const fn: QueryFn = ({ prompt, options }) => {
    calls.options = options;
    const it = prompt[Symbol.asyncIterator]();
    async function* gen(): AsyncGenerator<SDKMessage, void> {
      const first = await it.next();
      if (first.done) return;
      calls.inputs.push(first.value);
      for (const m of opts.messages ?? []) {
        if (calls.closed) return;
        yield m;
      }
    }
    const g = gen() as unknown as ReturnType<QueryFn>;
    Object.assign(g, {
      accountInfo: async () => opts.account ?? { tokenSource: "CLAUDE_CODE_OAUTH_TOKEN", apiProvider: "firstParty" },
      interrupt: async () => {
        calls.interrupted++;
        return undefined;
      },
      close: () => {
        calls.closed = true;
      },
      setModel: async (model?: string) => {
        calls.control.push(["setModel", model]);
        if (opts.refuse) throw new Error("refused");
      },
      setPermissionMode: async (mode: string) => {
        calls.control.push(["setPermissionMode", mode]);
        return opts.modeInEffect === undefined ? undefined : { mode: opts.modeInEffect };
      },
      applyFlagSettings: async (settings: unknown) => {
        calls.control.push(["applyFlagSettings", settings]);
      },
      supportedModels: async () => opts.models ?? [],
    });
    return g;
  };
  return { fn, calls };
}

/** Fake Query: after each user message arrives, replays that turn's messages. */
function scriptedQuery(turns: SDKMessage[][]) {
  const calls = { closed: false, interrupted: 0, inputs: 0 };
  const fn: QueryFn = ({ prompt }) => {
    const it = prompt[Symbol.asyncIterator]();
    async function* gen(): AsyncGenerator<SDKMessage, void> {
      for (const msgs of turns) {
        const next = await it.next();
        if (next.done) return;
        calls.inputs++;
        for (const m of msgs) yield m;
      }
    }
    const g = gen() as unknown as ReturnType<QueryFn>;
    Object.assign(g, {
      accountInfo: async () => ({ tokenSource: "CLAUDE_CODE_OAUTH_TOKEN", apiProvider: "firstParty" }),
      interrupt: async () => void calls.interrupted++,
      close: () => {
        calls.closed = true;
      },
    });
    return g;
  };
  return { fn, calls };
}

function events(): AgentEvents & { log: string[]; chunks: StreamChunk[] } {
  const log: string[] = [];
  const chunks: StreamChunk[] = [];
  return {
    log,
    chunks,
    onReady: () => log.push("ready"),
    onChunk: (c) => {
      chunks.push(c);
      log.push(`chunk:${c.type}`);
    },
    onSessionId: (id) => log.push(`session:${id}`),
    onAuthFailed: (e) => log.push(`auth-failed:${e.message}`),
    onBusy: (b) => log.push(`busy:${b}`),
    onExit: (e) => log.push(e ? `exit:${e.message}` : "exit"),
  };
}

const init = (apiKeySource: string) => ({ type: "system", subtype: "init", apiKeySource, session_id: "new-session-id" }) as unknown as SDKMessage;
const result = { type: "result", subtype: "success", is_error: false, result: "ok" } as unknown as SDKMessage;

describe("server/agent.ts buildOptions", () => {
  it("passes options.env without the 5 credential vars", () => {
    const env = buildOptions(config()).env!;
    for (const k of STRIPPED_CREDENTIALS) expect(env).not.toHaveProperty(k);
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toMatch(/^tok-/);
  });
  it("forks with resume + forkSession, no allowedTools shadowing canUseTool, html previews", () => {
    const o = buildOptions(config({ forkOf: "11111111-2222-3333-4444-555555555555" }));
    expect(o.resume).toBe("11111111-2222-3333-4444-555555555555");
    expect(o.forkSession).toBe(true);
    expect(o.allowedTools).toBeUndefined();
    expect(Object.keys(o.mcpServers ?? {})).toEqual(["vc"]);
    expect(SHOW_SCREEN_TOOL).toBe("mcp__vc__show_screen");
    expect(o.toolConfig?.askUserQuestion?.previewFormat).toBe("html");
    expect(buildOptions(config()).resume).toBeUndefined();
  });
  it("passes --permission-mode through; none keeps the settings' defaultMode", () => {
    expect(buildOptions(config({ permissionMode: "default" })).permissionMode).toBe("default");
    expect(buildOptions(config()).permissionMode).toBeUndefined();
  });
});

describe("server/agent.ts settingSourcesFor (trust)", () => {
  it("bare start without trust loads user settings only", () => {
    expect(settingSourcesFor(null, false)).toEqual(["user"]);
    expect(buildOptions(config({ trusted: false })).settingSources).toEqual(["user"]);
  });
  it("trusted bare start and forked start include project and local", () => {
    expect(settingSourcesFor(null, true)).toEqual(["user", "project", "local"]);
    expect(settingSourcesFor("id", false)).toEqual(["user", "project", "local"]);
  });
});

describe("server/agent.ts Agent billing guard", () => {
  it("aborts before any message when accountInfo shows an API key", async () => {
    const q = fakeQuery({ account: { tokenSource: "none", apiKeySource: "ANTHROPIC_API_KEY" } });
    const ev = events();
    const agent = new Agent(config(), ev, q.fn);
    await agent.start();
    expect(ev.log[0]).toMatch(/^auth-failed:/);
    expect(ev.log).not.toContain("ready");
    expect(q.calls.closed).toBe(true);
    expect(() => agent.send("hi")).toThrow();
    expect(q.calls.inputs).toHaveLength(0);
  });

  it("aborts when init apiKeySource is not none", async () => {
    const q = fakeQuery({ messages: [init("ANTHROPIC_API_KEY"), result] });
    const ev = events();
    const agent = new Agent(config(), ev, q.fn);
    await agent.start();
    agent.send("hi");
    await vi.waitFor(() => expect(ev.log.some((l) => l.startsWith("auth-failed:"))).toBe(true));
    expect(ev.log).not.toContain("chunk:RUN_FINISHED");
    expect(q.calls.closed).toBe(true);
  });

  it("runs when the subscription is used and reports busy around a turn", async () => {
    const q = fakeQuery({ messages: [init("none"), result] });
    const ev = events();
    const agent = new Agent(config(), ev, q.fn);
    await agent.start();
    expect(ev.log).toEqual(["ready"]);
    agent.send("hello");
    await vi.waitFor(() => expect(ev.log).toContain("chunk:RUN_FINISHED"));
    expect(q.calls.inputs[0]!.message).toEqual({ role: "user", content: "hello" });
    expect(agent.sessionId).toBe("new-session-id");
    expect(ev.log).toContain("session:new-session-id");
    expect(ev.log.slice(0, 2)).toEqual(["ready", "busy:true"]);
    expect(ev.log).toContain("busy:false");
  });
});

const textTurn = (id: string, text: string) => [
  { type: "assistant", message: { id, content: [{ type: "text", text }] }, parent_tool_use_id: null } as unknown as SDKMessage,
  result,
];
const runIds = (chunks: StreamChunk[], type: string) => chunks.filter((c) => c.type === type).map((c) => (c as { runId?: string }).runId);

describe("server/agent.ts turns (AG-UI runs)", () => {
  it("turns on partial messages", () => {
    expect(buildOptions(config()).includePartialMessages).toBe(true);
  });

  it("two sends are two runs with different ids, the second starting after the first finished", async () => {
    const q = scriptedQuery([[init("none"), ...textTurn("m1", "one")], textTurn("m2", "two")]);
    const ev = events();
    const agent = new Agent(config(), ev, q.fn);
    await agent.start();
    agent.send("a");
    agent.send("b");
    await vi.waitFor(() => expect(runIds(ev.chunks, "RUN_FINISHED")).toHaveLength(2));
    const started = runIds(ev.chunks, "RUN_STARTED");
    expect(started).toHaveLength(2);
    expect(started[0]).not.toBe(started[1]);
    const types: string[] = ev.chunks.map((c) => c.type);
    expect(types.indexOf("RUN_FINISHED")).toBeLessThan(types.lastIndexOf("RUN_STARTED"));
  });

  it("output with no turn waiting gets a run of its own: a stray result first, or a turn the CLI started", async () => {
    // A fork's carried-over task notice ends the waiting turn early; the real answer follows.
    const q = scriptedQuery([[init("none"), result, ...textTurn("m1", "one")]]);
    const ev = events();
    const agent = new Agent(config(), ev, q.fn);
    await agent.start();
    agent.send("a", "run-from-browser");
    await vi.waitFor(() => expect(runIds(ev.chunks, "RUN_FINISHED")).toHaveLength(2));
    const started = runIds(ev.chunks, "RUN_STARTED");
    expect(started[0]).toBe("run-from-browser");
    expect(started[1]).toMatch(/^run-/);
    expect(ev.chunks.some((c) => c.type === "TEXT_MESSAGE_CONTENT" && (c as { delta?: string }).delta === "one")).toBe(true);
    expect(ev.log.filter((l) => l.startsWith("busy:"))).toEqual(["busy:true", "busy:false", "busy:true", "busy:false"]);
  });

  it("a background subagent's output after the turn ended opens no run, and goes to onSubagent", async () => {
    const sub = (type: "assistant" | "user", content: unknown[]) =>
      ({ type, parent_tool_use_id: "toolu_agent", message: { role: type, content } }) as unknown as SDKMessage;
    const started = { type: "system", subtype: "task_started", task_id: "t1", tool_use_id: "toolu_agent", description: "Scan", subagent_type: "Explore", is_backgrounded: true } as unknown as SDKMessage;
    const q = scriptedQuery([
      [init("none"), result, started, sub("assistant", [{ type: "tool_use", id: "toolu_r", name: "Read", input: { file_path: "/a.ts" } }]), sub("user", [{ type: "tool_result", tool_use_id: "toolu_r" }])],
    ]);
    const ev = events();
    const seen: string[] = [];
    const agent = new Agent(config(), { ...ev, onSubagent: (s) => seen.push(`${s.id}:${s.steps.map((x) => (x.kind === "tool" ? x.status : "text")).join(",")}`) }, q.fn);
    await agent.start();
    agent.send("a");
    await vi.waitFor(() => expect(seen.at(-1)).toBe("t1:done"));
    expect(runIds(ev.chunks, "RUN_STARTED")).toHaveLength(1);
    expect(ev.log.filter((l) => l.startsWith("busy:"))).toEqual(["busy:true", "busy:false"]);
    expect(buildOptions(config()).forwardSubagentText).toBe(true);
    expect(buildOptions(config()).perTaskStopAffordance).toBe(true);
  });

  it("chunks carry the runId the browser made", async () => {
    const q = scriptedQuery([[init("none"), ...textTurn("m1", "one")]]);
    const ev = events();
    const agent = new Agent(config(), ev, q.fn);
    await agent.start();
    agent.send("a", "run-from-browser");
    await vi.waitFor(() => expect(runIds(ev.chunks, "RUN_FINISHED")).toEqual(["run-from-browser"]));
    expect(runIds(ev.chunks, "RUN_STARTED")).toEqual(["run-from-browser"]);
  });

  it("a failed result with subtype success becomes RUN_ERROR with the text", async () => {
    const failed = { type: "result", subtype: "success", is_error: true, result: "Prompt is too long" } as unknown as SDKMessage;
    const q = scriptedQuery([[init("none"), failed]]);
    const ev = events();
    const agent = new Agent(config(), ev, q.fn);
    await agent.start();
    agent.send("a");
    await vi.waitFor(() => expect(ev.chunks.some((c) => c.type === "RUN_ERROR")).toBe(true));
    expect(ev.chunks.find((c) => c.type === "RUN_ERROR")).toMatchObject({ message: "Prompt is too long", code: "error_result" });
  });

  it("closing mid-turn closes open tool calls and ends the run with RUN_ERROR", async () => {
    const toolUse = { type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] }, parent_tool_use_id: null } as unknown as SDKMessage;
    const q = scriptedQuery([[init("none"), toolUse]]);
    const ev = events();
    const agent = new Agent(config(), ev, q.fn);
    await agent.start();
    agent.send("a");
    await vi.waitFor(() => expect(ev.chunks.some((c) => c.type === "TOOL_CALL_END")).toBe(true));
    agent.close();
    await vi.waitFor(() => expect(ev.chunks.at(-1)?.type).toBe("RUN_ERROR"));
    const types: string[] = ev.chunks.map((c) => c.type);
    expect(types.indexOf("TOOL_CALL_RESULT")).toBeGreaterThan(-1);
    expect(types.indexOf("TOOL_CALL_RESULT")).toBeLessThan(types.lastIndexOf("RUN_ERROR"));
  });
});

describe("server/agent.ts hooks", () => {
  const fixture = JSON.parse(readFileSync(new URL("../../fixtures/p8-stop-hook.json", import.meta.url), "utf8")) as { stops: Record<string, unknown>[] };

  it("no hooks unless the app asks for them", () => {
    expect(buildOptions(config()).hooks).toBeUndefined();
  });

  it("Stop hook over the P8 stops: blocks once with a reason, then lets the turn end", async () => {
    const store = new ContractStore(new SessionFiles(tempDir(), "s1"));
    store.save({ screen: "layout.html", version: 1, state: "agreed", reminded: false, file: "contract-layout-1.html", rows: [], updatedAt: 0 });
    const options = buildOptions(config({ onStop: (input) => store.stopCheck(input, true) }));
    const stop = options.hooks!.Stop![0]!.hooks[0]!;
    const out = [];
    for (const input of fixture.stops) out.push(await stop(input as never, undefined, { signal: new AbortController().signal }));
    expect(out[0]).toMatchObject({ decision: "block", reason: expect.stringContaining("Compare") });
    expect(out[1]).toEqual({});
    expect(out[2]).toEqual({});
  });

  it("an edit tool's PostToolUse hook reports the edit", async () => {
    const edits: unknown[] = [];
    const options = buildOptions(config({ onEdit: (i) => void edits.push(i) }));
    const post = options.hooks!.PostToolUse![0]!;
    expect(post.matcher).toBe(EDIT_TOOLS);
    const input = { hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "a.ts" } };
    expect(await post.hooks[0]!(input as never, "t", { signal: new AbortController().signal })).toEqual({});
    expect(edits).toEqual([{ toolName: "Edit", toolInput: { file_path: "a.ts" } }]);
  });

  it("an edit tool's PreToolUse hook passes the tool and input on, and returns the app's answer", async () => {
    const deny = { hookSpecificOutput: { hookEventName: "PreToolUse" as const, permissionDecision: "deny" as const, permissionDecisionReason: "show it first" } };
    const seen: unknown[] = [];
    const options = buildOptions(config({ beforeEdit: (i) => (seen.push(i), i.toolName === "Write" ? deny : {}) }));
    const pre = options.hooks!.PreToolUse![0]!;
    expect(pre.matcher).toBe(GATED_TOOLS);
    expect(new RegExp(`^(${pre.matcher})$`).test("Bash")).toBe(true);
    const run = (tool: string) => pre.hooks[0]!({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: { file_path: "a.ts" } } as never, "t", { signal: new AbortController().signal });
    expect(await run("Write")).toEqual(deny);
    expect(await run("Edit")).toEqual({});
    expect(seen).toEqual([
      { toolName: "Write", toolInput: { file_path: "a.ts" } },
      { toolName: "Edit", toolInput: { file_path: "a.ts" } },
    ]);
    expect(options.hooks!.PostToolUse).toBeUndefined();
  });
});

describe("server/agent.ts bundled plugin", () => {
  it("passes the plugin folder with MCP discovery off, and nothing without one", () => {
    expect(buildOptions(config({ pluginDir: "/app/src/plugin" })).plugins).toEqual([{ type: "local", path: "/app/src/plugin", skipMcpDiscovery: true }]);
    expect(buildOptions(config())).not.toHaveProperty("plugins");
  });

  it("hasPluginCommands looks for a vc: command", () => {
    expect(hasPluginCommands([{ name: "compact" }, { name: "vc:redesign" }])).toBe(true);
    expect(hasPluginCommands([{ name: "compact" }, { name: "vcx" }])).toBe(false);
    expect(hasPluginCommands([])).toBe(false);
  });
});

describe("server/agent.ts edit paths", () => {
  it("editTarget reads file_path, or notebook_path for NotebookEdit", () => {
    expect(editTarget("Edit", { file_path: "/p/a.ts" })).toBe("/p/a.ts");
    expect(editTarget("MultiEdit", { file_path: "b.ts", edits: [] })).toBe("b.ts");
    expect(editTarget("Write", { file_path: "c.ts", content: "" })).toBe("c.ts");
    expect(editTarget("NotebookEdit", { notebook_path: "/p/n.ipynb" })).toBe("/p/n.ipynb");
    expect(editTarget("NotebookEdit", { file_path: "/p/n.ipynb" })).toBeNull();
    expect(editTarget("Edit", {})).toBeNull();
    expect(editTarget("Edit", null)).toBeNull();
  });

  it("insideProject: inside, outside, relative, .. escapes and sibling prefixes", () => {
    const root = realpathSync(tempDir());
    const proj = join(root, "proj");
    mkdirSync(join(proj, "src"), { recursive: true });
    mkdirSync(join(root, "proj-other"));
    expect(insideProject(join(proj, "src", "a.ts"), proj)).toBe(true);
    expect(insideProject(join(proj, "new", "deep", "b.ts"), proj)).toBe(true);
    expect(insideProject("src/a.ts", proj)).toBe(true);
    expect(insideProject("../outside.ts", proj)).toBe(false);
    expect(insideProject(join(proj, "src", "..", "..", "x.ts"), proj)).toBe(false);
    expect(insideProject(join(root, "proj-other", "a.ts"), proj)).toBe(false);
    expect(insideProject("/etc/hosts", proj)).toBe(false);
  });

  it("insideProject resolves symlinks on both sides and exempts the artifact root under cwd", () => {
    const root = realpathSync(tempDir());
    const real = join(root, "real");
    mkdirSync(join(real, ".cache", "artifacts"), { recursive: true });
    const link = join(root, "link");
    symlinkSync(real, link);
    expect(insideProject(join(real, "a.ts"), link)).toBe(true);
    expect(insideProject(join(link, "a.ts"), real)).toBe(true);
    const artifacts = join(link, ".cache", "artifacts");
    expect(insideProject(join(real, ".cache", "artifacts", "x", "screen.html"), link, [artifacts])).toBe(false);
    expect(insideProject(join(real, ".cache", "other.ts"), link, [artifacts])).toBe(true);
  });
});

describe("server/agent.ts resume", () => {
  const ID = "11111111-2222-3333-4444-555555555555";
  it("an in-place resume has no forkSession and keeps the stored trust; a fork copies", () => {
    const inPlace = buildOptions(config({ resume: { id: ID, fork: false }, trusted: false }));
    expect(inPlace.resume).toBe(ID);
    expect(inPlace.forkSession).toBeUndefined();
    expect(inPlace.settingSources).toEqual(["user"]);
    expect(buildOptions(config({ resume: { id: ID, fork: false }, trusted: true })).settingSources).toEqual(["user", "project", "local"]);
    const fork = buildOptions(config({ resume: { id: ID, fork: true } }));
    expect(fork).toMatchObject({ resume: ID, forkSession: true, settingSources: ["user", "project", "local"] });
    expect(buildOptions(config({ forkOf: ID }))).toMatchObject({ resume: ID, forkSession: true });
    expect(buildOptions(config())).not.toHaveProperty("resume");
  });
});

describe("server/agent.ts session controls", () => {
  const MODELS = [
    { value: "default", displayName: "Default (recommended)", description: "Opus", resolvedModel: "claude-opus-5-5", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
    { value: "sonnet", displayName: "Sonnet", description: "Fast", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high"] },
    { value: "haiku", displayName: "Haiku", description: "Fastest", supportsEffort: false },
  ];

  async function started(opts: Parameters<typeof fakeQuery>[0] = {}) {
    const { fn, calls } = fakeQuery({ models: MODELS, ...opts });
    const agent = new Agent(config(), events(), fn);
    await agent.start();
    return { agent, calls };
  }

  it("maps supportedModels with their effort levels", async () => {
    const { agent } = await started();
    expect(await agent.control.models()).toEqual([
      { value: "default", displayName: "Default (recommended)", description: "Opus", resolvedModel: "claude-opus-5-5", efforts: ["low", "medium", "high", "xhigh", "max"] },
      { value: "sonnet", displayName: "Sonnet", description: "Fast", resolvedModel: null, efforts: ["low", "medium", "high"] },
      { value: "haiku", displayName: "Haiku", description: "Fastest", resolvedModel: null, efforts: [] },
    ]);
    expect(modelOptions([{ value: "x", displayName: "X", description: "", supportedEffortLevels: ["high", "turbo" as never] }])[0]!.efforts).toEqual(["high"]);
  });

  it("setModel(null) clears the model; effort goes through applyFlagSettings; setMode reports the mode in effect", async () => {
    const { agent, calls } = await started({ modeInEffect: "default" });
    await agent.control.setModel("sonnet");
    await agent.control.setModel(null);
    await agent.control.setEffort("high");
    await agent.control.setEffort(null);
    expect(await agent.control.setMode("acceptEdits")).toBe("default");
    expect(calls.control).toEqual([
      ["setModel", "sonnet"],
      ["setModel", undefined],
      ["applyFlagSettings", { effortLevel: "high" }],
      ["applyFlagSettings", { effortLevel: null }],
      ["setPermissionMode", "acceptEdits"],
    ]);
  });

  it("setMode falls back to the asked mode when the CLI names none; controls reject once closed", async () => {
    const { agent } = await started();
    expect(await agent.control.setMode("plan")).toBe("plan");
    agent.close();
    await expect(agent.control.setModel("sonnet")).rejects.toThrow(/stopped/);
  });

  it("model and effort go into the options a session starts with", () => {
    expect(buildOptions(config({ model: "sonnet", effort: "low" }))).toMatchObject({ model: "sonnet", effort: "low" });
    const plain = buildOptions(config({ model: null, effort: null }));
    expect(plain).not.toHaveProperty("model");
    expect(plain).not.toHaveProperty("effort");
  });
});
