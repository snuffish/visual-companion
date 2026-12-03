import type { Options, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it, vi } from "vitest";
import { Agent, buildOptions, settingSourcesFor, type AgentConfig, type AgentEvents, type QueryFn } from "../../server/agent.js";
import { STRIPPED_CREDENTIALS, buildSdkEnv } from "../../server/env.js";
import { SHOW_SCREEN_TOOL } from "../../server/permissions.js";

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
    ...over,
  };
}

/** Fake Query: replays `messages` after the first user message arrives. */
function fakeQuery(opts: { account?: Record<string, unknown>; messages?: SDKMessage[] }) {
  const calls: { options?: Options; inputs: SDKUserMessage[]; closed: boolean; interrupted: number } = { inputs: [], closed: false, interrupted: 0 };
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
    });
    return g;
  };
  return { fn, calls };
}

function events(): AgentEvents & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    onReady: () => log.push("ready"),
    onMessage: (m) => log.push(`msg:${m.type}`),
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
    expect(ev.log).not.toContain("msg:result");
    expect(q.calls.closed).toBe(true);
  });

  it("runs when the subscription is used and reports busy around a turn", async () => {
    const q = fakeQuery({ messages: [init("none"), result] });
    const ev = events();
    const agent = new Agent(config(), ev, q.fn);
    await agent.start();
    expect(ev.log).toEqual(["ready"]);
    agent.send("hello");
    await vi.waitFor(() => expect(ev.log).toContain("busy:false"));
    expect(q.calls.inputs[0]!.message).toEqual({ role: "user", content: "hello" });
    expect(agent.sessionId).toBe("new-session-id");
    expect(ev.log.slice(0, 5)).toEqual(["ready", "busy:true", "msg:system", "msg:result", "busy:false"]);
  });
});
