import type { SDKSessionInfo, SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findInTranscript, historyMessages, listHistory, searchHistory, toUIMessages } from "../../../src/server/session/history.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { FakeClock, tempDir } from "../helpers.js";

const ID = "11111111-2222-3333-4444-555555555555";
const ID2 = "66666666-7777-8888-9999-aaaaaaaaaaaa";

const msg = (type: "user" | "assistant", uuid: string, content: unknown, parent: string | null = null) =>
  ({ type, uuid, session_id: ID, message: { content }, parent_tool_use_id: parent }) as SessionMessage;

describe("server/history.ts", () => {
  it("toUIMessages keeps the conversation and drops harness wrappers and subagent turns", () => {
    const out = toUIMessages([
      msg("user", "u0", "<command-name>/clear</command-name>"),
      msg("user", "u1", [{ type: "text", text: "Fix the build" }, { type: "image", source: {} }]),
      msg("assistant", "a1", [{ type: "thinking", thinking: "look first" }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "npm run build" } }]),
      msg("assistant", "s1", [{ type: "text", text: "subagent chatter" }], "t1"),
      msg("user", "r1", [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "ok" }] }]),
      msg("assistant", "a2", [{ type: "text", text: "Fixed." }]),
    ]);
    expect(out.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(out[0]!.parts).toEqual([
      { type: "text", content: "Fix the build" },
      { type: "text", content: "[image]" },
    ]);
    // The tool result and the following text stay on the same assistant message.
    expect(out[1]!.parts.map((p) => p.type)).toEqual(["thinking", "tool-call", "tool-result", "text"]);
    expect(JSON.stringify(out)).not.toContain("subagent chatter");
  });

  it("listHistory leaves out sessions with no folder and sorts newest first", async () => {
    const list = vi.fn(async () =>
      [
        { sessionId: ID, summary: "Old one", cwd: "/a", lastModified: 1 },
        { sessionId: ID2, firstPrompt: "New one", cwd: "/b", lastModified: 5, gitBranch: "main" },
        { sessionId: "x", summary: "No folder", lastModified: 9 },
      ] as SDKSessionInfo[],
    );
    const out = await listHistory(list, new Map([[ID2, 3]]));
    expect(out.map((s) => s.title)).toEqual(["New one", "Old one"]);
    expect(out[0]).toMatchObject({ cwd: "/b", gitBranch: "main", screens: 3 });
    expect(out[1]).toMatchObject({ gitBranch: null, screens: 0 });
  });

  it("findInTranscript matches conversation text in any case, never tool output, harness text or subagent turns", () => {
    const line = (o: unknown) => JSON.stringify(o);
    const raw = [
      line({ type: "user", message: { content: "<system-reminder>needle in a reminder</system-reminder>" } }),
      line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "needle in tool output" }] } }),
      line({ type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "needle from a subagent" }] } }),
      line({ type: "assistant", message: { content: [{ type: "text", text: `${"x".repeat(100)} the "Needle"\nhere ${"y".repeat(100)}` }] } }),
    ].join("\n");
    const hit = findInTranscript(raw, 'the "needle"');
    expect(hit).toMatch(/^….*the "Needle" here.*…$/);
    expect(hit).not.toContain("\n");
    expect(findInTranscript(raw.split("\n").slice(0, 3).join("\n"), "needle")).toBeNull();
    expect(findInTranscript(raw, "absent")).toBeNull();
  });

  it("searchHistory searches the listed sessions' transcripts, in list order", async () => {
    const root = tempDir();
    mkdirSync(join(root, "-p-a"));
    mkdirSync(join(root, "-p-b"));
    const say = (text: string) => JSON.stringify({ type: "user", message: { content: text } });
    writeFileSync(join(root, "-p-a", `${ID}.jsonl`), say("fix the rewind bug"));
    writeFileSync(join(root, "-p-b", `${ID2}.jsonl`), say("REWIND again"));
    const out = await searchHistory(" rewind ", [ID2, ID, "33333333-2222-3333-4444-555555555555"], { root });
    expect(out.map((m) => m.sessionId)).toEqual([ID2, ID]);
    expect(out[1]!.snippet).toBe("fix the rewind bug");
    expect(await searchHistory("r", [ID], { root })).toEqual([]);
    expect(await searchHistory("rewind", [ID, ID2], { root, stale: () => true })).toEqual([]);
  });

  it("historyMessages refuses anything but a session id", async () => {
    const read = vi.fn(async () => []);
    await expect(historyMessages("../../etc/passwd", read)).rejects.toThrow("not a session id");
    expect(read).not.toHaveBeenCalled();
  });
});

function setup() {
  const hub = new Hub({ files: new SessionFiles(tempDir(), "s1"), context: { cwd: "/w", forkOf: null, sessionId: ID }, screenUrl: (id) => `/cap/c/${id}`, clock: new FakeClock() });
  const got: ServerMsg[] = [];
  const client: Client = { send: (m) => got.push(m) };
  hub.connect(client);
  got.length = 0;
  return { hub, client, got };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("server/hub.ts history", () => {
  it("answers list and preview, and errors for a bad id", async () => {
    const { hub, client, got } = setup();
    hub.configure({
      history: {
        list: async () => [{ sessionId: ID2, title: "t", cwd: "/b", lastModified: 1, gitBranch: null, screens: 0 }],
        preview: async () => ({ cwd: "/b", messages: [] }),
      },
    });
    hub.handle(client, { type: "list-sessions" });
    hub.handle(client, { type: "preview-session", sessionId: ID2 });
    hub.handle(client, { type: "preview-session", sessionId: "nope" });
    await flush();
    expect(got).toContainEqual({ type: "sessions", sessions: [expect.objectContaining({ sessionId: ID2 })], current: ID });
    expect(got).toContainEqual({ type: "session-preview", sessionId: ID2, cwd: "/b", messages: [] });
    expect(got).toContainEqual({ type: "error", message: "That is not a session id." });
  });

  it("answers a conversation search with the words it was for", async () => {
    const { hub, client, got } = setup();
    const search = vi.fn(async () => [{ sessionId: ID2, snippet: "s" }]);
    hub.configure({ history: { list: async () => [], preview: async () => ({ cwd: "/", messages: [] }), search } });
    hub.handle(client, { type: "search-sessions", query: "rewind" });
    await flush();
    expect(search).toHaveBeenCalledWith("rewind");
    expect(got).toContainEqual({ type: "session-matches", query: "rewind", matches: [{ sessionId: ID2, snippet: "s" }] });
  });

  it("passes switches to onSwitch, and still lists sessions after the agent stopped", async () => {
    const { hub, client, got } = setup();
    const onSwitch = vi.fn(async () => {});
    hub.configure({ history: { list: async () => [], preview: async () => ({ cwd: "/", messages: [] }) }, onSwitch });
    hub.stop();
    hub.handle(client, { type: "switch-session", sessionId: ID2 });
    hub.handle(client, { type: "new-session" });
    hub.handle(client, { type: "list-sessions" });
    await flush();
    expect(onSwitch.mock.calls).toEqual([[{ kind: "fork", sessionId: ID2 }], [{ kind: "new" }]]);
    expect(got.some((m) => m.type === "sessions")).toBe(true);
  });

  it("reset sends a hello with a new thread id and the loaded history", () => {
    const { hub, got } = setup();
    const before = hub.threadId;
    hub.stop();
    hub.reset({ cwd: "/b", forkOf: ID2, sessionId: null }, [{ id: "m1", role: "user", parts: [{ type: "text", content: "hi" }] }]);
    const hello = got.findLast((m) => m.type === "hello");
    expect(hello).toMatchObject({ context: { cwd: "/b", forkOf: ID2 }, stopped: false, busy: false, auth: "starting" });
    expect(hello && hello.type === "hello" && hello.threadId).not.toBe(before);
    expect(hello && hello.type === "hello" && hello.messages).toHaveLength(1);
  });
});
