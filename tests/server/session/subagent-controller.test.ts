import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { NOTE_PINS_CAP, subagentNoteText } from "../../../src/server/session/subagent-controller.js";
import { SubagentTracker } from "../../../src/server/agent/subagents.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import type { ServerMsg, SubagentInfo } from "../../../src/shared/protocol.js";
import { FakeClock, tempDir } from "../helpers.js";

const info = (over: Partial<SubagentInfo> = {}): SubagentInfo => ({
  id: "task1",
  toolUseId: "call1",
  parentId: null,
  description: "Find auth code",
  agentType: "Explore",
  prompt: null,
  status: "running",
  background: false,
  startedAt: 1,
  endedAt: null,
  tokens: null,
  toolUses: 1,
  summary: null,
  result: null,
  steps: [
    { kind: "text", text: "Searching the repo" },
    { kind: "tool", id: "r1", name: "Grep", detail: "login", status: "done" },
  ],
  droppedSteps: 3,
  ...over,
});

function setup() {
  const files = new SessionFiles(tempDir(), "app");
  const hub = new Hub({ files, context: { cwd: "/w", forkOf: null, sessionId: null }, screenUrl: (id) => id, clock: new FakeClock() });
  const got: ServerMsg[] = [];
  const t: Client = { send: (m) => void got.push(m) };
  hub.connect(t);
  const sent: string[] = [];
  const stopped: string[] = [];
  hub.attachAgent({ send: (text) => void sent.push(text), interrupt: async () => {}, stopTask: async (id) => void stopped.push(id), close: () => {}, sessionId: "s1" });
  return { hub, files, t, got, sent, stopped };
}

describe("steer subagents (D5)", () => {
  it("the note names the subagent, quotes the pinned steps by number and says how to pass it on", () => {
    const text = subagentNoteText(info({ name: "auth-finder" }), " Skip the tests folder ", [4, 3, 99]);
    expect(text).toBe(
      [
        "About subagent Explore · Find auth code (task task1, name auth-finder): Skip the tests folder",
        "",
        "The steps the user pinned:",
        "",
        "> Searching the repo\n\n> Grep · login (done)",
        "",
        'The user cannot reach the subagent directly. If it should hear this, pass it on with SendMessage (to: "auth-finder"); otherwise act on it yourself.',
      ].join("\n"),
    );
    expect(subagentNoteText(info({ status: "completed" }), "x", [])).toContain("The subagent has finished; act on this yourself.");
    expect(subagentNoteText(info(), "x", [])).toContain('SendMessage (to: "task1")');
  });

  it("caps the pinned quotes at 4 KB and says how many were left out", () => {
    const long = { kind: "text" as const, text: "y".repeat(3000) };
    const text = subagentNoteText(info({ steps: [long, long, long], droppedSteps: 0 }), "x", [0, 1, 2]);
    expect(text.length).toBeLessThan(NOTE_PINS_CAP + 600);
    expect(text).toContain("(2 more pinned steps left out: over 4096 characters.)");
  });

  it("Stop calls stopTask for a running subagent and logs it without text; a note becomes a message to Claude", () => {
    const { hub, t, got, sent, stopped, files } = setup();
    hub.updateSubagent(info());
    hub.handle(t, { type: "stop-subagent", id: "task1" });
    expect(stopped).toEqual(["task1"]);
    hub.handle(t, { type: "subagent-note", id: "task1", text: "look at src/auth", pins: [4] });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^About subagent Explore · Find auth code \(task task1\): look at src\/auth/);
    expect(sent[0]).toContain("> Grep · login (done)");
    expect(got).toContainEqual({ type: "subagent-note-sent", id: "task1" });
    const events = readFileSync(join(files.dir, "events"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(events.map((e) => e.type)).toEqual(["subagent-stop", "subagent-note"]);
    expect(events[1]).toMatchObject({ chars: 16, pins: 1 });
    expect(JSON.stringify(events)).not.toContain("src/auth");
  });

  it("refuses an unknown subagent, an empty note, and does not stop one that ended", () => {
    const { hub, t, got, stopped, sent } = setup();
    hub.handle(t, { type: "stop-subagent", id: "nope" });
    expect(got.pop()).toEqual({ type: "error", message: "No such subagent." });
    hub.updateSubagent(info({ status: "completed" }));
    hub.handle(t, { type: "stop-subagent", id: "task1" });
    expect(stopped).toEqual([]);
    hub.handle(t, { type: "subagent-note", id: "task1", text: "  " });
    expect(got.pop()).toEqual({ type: "error", message: "message is empty" });
    expect(sent).toEqual([]);
  });

  it("the tracker keeps the name the main thread gave the Agent call", () => {
    const seen: SubagentInfo[] = [];
    const tr = new SubagentTracker((s) => void seen.push(s), () => 1);
    tr.handle({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "call1", name: "Agent", input: { name: "auth-finder", prompt: "p" } }] } } as unknown as SDKMessage);
    tr.handle({ type: "system", subtype: "task_started", task_id: "task1", tool_use_id: "call1", subagent_type: "Explore", description: "d" } as unknown as SDKMessage);
    expect(seen.at(-1)?.name).toBe("auth-finder");
  });
});
