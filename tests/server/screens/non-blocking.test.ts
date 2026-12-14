import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Hub, type AgentLike, type Client } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { findScreens } from "../../../src/server/screens/screen-log.js";
import { showScreenServer } from "../../../src/server/screens/show-screen.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { EventType } from "@tanstack/ai";
import { FakeClock, tempDir } from "../helpers.js";

function setup() {
  const files = new SessionFiles(tempDir(), "app1");
  const hub = new Hub({ files, context: { cwd: "/w", forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, clock: new FakeClock() });
  const got: ServerMsg[] = [];
  const t: Client = { send: (m) => void got.push(m) };
  hub.connect(t);
  const sent: string[] = [];
  let interrupted = 0;
  const agent: AgentLike = { send: (text) => void sent.push(text), interrupt: async () => void interrupted++, close: () => {}, sessionId: "s1" };
  hub.attachAgent(agent);
  return { hub, files, t, got, sent, interrupted: () => interrupted };
}

/** The transcript as the last hello or snapshot showed it: role and first text of each message. */
function chat(hub: Hub): { role: string; text: string }[] {
  const got: ServerMsg[] = [];
  hub.connect({ send: (m) => void got.push(m) });
  const hello = got.find((m) => m.type === "hello") as Extract<ServerMsg, { type: "hello" }>;
  return (hello.messages as { role: string; parts: { type: string; content?: string; text?: string }[] }[]).map((m) => ({
    role: m.role,
    text: m.parts.map((p) => p.content ?? p.text ?? "").join(""),
  }));
}

describe("show_screen with wait: false", () => {
  it("returns shown at once; the screen stays open and Send reaches Claude as a chat message", async () => {
    const { hub, t, sent } = setup();
    const o = await hub.screens.show("board.html", "<p>step 1</p>", undefined, { wait: false });
    expect(o).toEqual({ status: "shown", file: "board.html" });
    const card = hub.screens.current()!;
    expect(card.file).toBe("board.html");
    hub.handle(t, { type: "screen-submit", id: card.id, result: { choices: ["a"], message: "looks right" } });
    expect(hub.screens.current()).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("The user answered screen `board.html`, which you showed with `wait: false`");
    expect(sent[0]).toContain('"message": "looks right"');
  });

  it("a drawn box on the answer brings its crop as an image, and strokes stay out of the text", async () => {
    const { hub, t } = setup();
    const images: unknown[] = [];
    const texts: string[] = [];
    hub.attachAgent({ send: (text: string, _runId?: string, imgs?: unknown[]) => void (texts.push(text), images.push(...(imgs ?? []))), interrupt: async () => {}, close: () => {}, sessionId: "s1" } as AgentLike);
    hub.configure({ cropScreen: async (_f, s) => ({ shapes: s.map((d) => ({ drawing: { ...d, image: "/x/board-1.png" }, png: "QUJD" })) }) });
    await hub.screens.show("board.html", "<p>x</p>", undefined, { wait: false });
    const drawing = { kind: "mark", x: 0, y: 0, w: 20, h: 20, width: 800, note: "n", elements: ["#a"], strokes: [[[1, 1], [9, 9]]], arrows: [] };
    hub.handle(t, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["a"], drawings: [drawing] } });
    await expect.poll(() => images.length).toBe(1);
    expect(images[0]).toEqual({ mimeType: "image/png", data: "QUJD" });
    expect(texts[0]).toContain("which you showed with `wait: false`");
    expect(texts[0]).toContain("/x/board-1.png");
    expect(texts[0]).not.toContain('"strokes"');
  });

  it("answers are sent in the order they were given, also when an earlier one waits for its crop", async () => {
    const { hub, t } = setup();
    const texts: string[] = [];
    hub.attachAgent({ send: (text: string) => void texts.push(text), interrupt: async () => {}, close: () => {}, sessionId: "s1" } as AgentLike);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    hub.configure({ cropScreen: async (_f, s) => (await gate, { shapes: s.map((d) => ({ drawing: { ...d, image: "/x/c.png" }, png: "QUJD" })) }) });
    const drawing = { kind: "mark", x: 0, y: 0, w: 20, h: 20, width: 800, note: "n", elements: ["#a"], strokes: [[[1, 1], [9, 9]]], arrows: [] };
    await hub.screens.show("one.html", "<p>1</p>", undefined, { wait: false });
    hub.handle(t, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["a"], drawings: [drawing] } });
    await hub.screens.show("two.html", "<p>2</p>", undefined, { wait: false });
    hub.handle(t, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["b"] } });
    // The second needs no crop, but waits behind the first.
    expect(texts).toEqual([]);
    release();
    await expect.poll(() => texts.length).toBe(2);
    expect(texts[0]).toContain("one.html");
    expect(texts[1]).toContain("two.html");
  });

  it("an answer whose crops finish after the agent changed is not sent to the new one, and says so", async () => {
    const { hub, t, got } = setup();
    const first: string[] = [];
    const second: string[] = [];
    hub.attachAgent({ send: (text: string) => void first.push(text), interrupt: async () => {}, close: () => {}, sessionId: "s1" } as AgentLike);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    hub.configure({ cropScreen: async (_f, s) => (await gate, { shapes: s.map((d) => ({ drawing: { ...d, image: "/x/c.png" }, png: "QUJD" })) }) });
    const drawing = { kind: "mark", x: 0, y: 0, w: 20, h: 20, width: 800, note: "n", elements: ["#a"], strokes: [[[1, 1], [9, 9]]], arrows: [] };
    await hub.screens.show("one.html", "<p>1</p>", undefined, { wait: false });
    hub.handle(t, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["a"], drawings: [drawing] } });
    hub.attachAgent({ send: (text: string) => void second.push(text), interrupt: async () => {}, close: () => {}, sessionId: "s2" } as AgentLike);
    release();
    await expect.poll(() => JSON.stringify(got)).toContain("was not sent");
    expect([...first, ...second]).toEqual([]);
  });

  it("an answer sent while a turn runs is queued after that turn: the turn's text stays before it", async () => {
    const { hub, t, sent } = setup();
    await hub.screens.show("board.html", "<p>x</p>", undefined, { wait: false });
    hub.handle(t, { type: "send", text: "build it" });
    const runId = "run-1";
    hub.onAgentChunk({ type: EventType.RUN_STARTED, runId, threadId: hub.threadId, timestamp: 1 } as never);
    hub.onAgentChunk({ type: EventType.TEXT_MESSAGE_START, messageId: "m1", role: "assistant", timestamp: 2 } as never);
    hub.onAgentChunk({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: "m1", delta: "Building", timestamp: 3 } as never);
    // The user answers the board mid-turn.
    hub.handle(t, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["a"] } });
    expect(sent).toEqual(["build it", expect.stringContaining("board.html")]);
    hub.onAgentChunk({ type: EventType.TEXT_MESSAGE_END, messageId: "m1", timestamp: 4 } as never);
    hub.onAgentChunk({ type: EventType.RUN_FINISHED, runId, threadId: hub.threadId, timestamp: 5 } as never);
    const roles = chat(hub).map((m) => `${m.role}:${m.text.slice(0, 20)}`);
    // The answer joins the chat after the text the turn had streamed so far.
    expect(roles).toEqual(["user:build it", "assistant:Building", "user:The user answered sc"]);
  });

  it("Stop leaves it open; another screen supersedes it without a message", async () => {
    const { hub, t, sent, interrupted } = setup();
    await hub.screens.show("board.html", "<p>x</p>", undefined, { wait: false });
    hub.setBusy(true);
    hub.handle(t, { type: "interrupt" });
    expect(interrupted()).toBe(1);
    expect(hub.screens.current()?.file).toBe("board.html");
    void hub.screens.show("question.html", "<p>?</p>");
    expect(hub.screens.current()?.file).toBe("question.html");
    expect(sent).toEqual([]);
    // A blocking screen still closes on Stop.
    hub.setBusy(true);
    hub.handle(t, { type: "interrupt" });
    expect(hub.screens.current()).toBeNull();
  });

  it("is brought back after a restart like any open screen", async () => {
    const { hub, files } = setup();
    hub.setContext({ sessionId: "s1" });
    await hub.screens.show("board.html", "<p>x</p>", undefined, { wait: false });
    const found = findScreens([files.root], "s1");
    expect(found.pending).toBe(true);
    expect(found.screens.at(-1)!.file).toBe("board.html");
  });
});

describe("update_screen (ScreenBroker.update)", () => {
  it("rewrites the open screen in place: same id and file, a new rev, and every tab hears of it", async () => {
    const { hub, got } = setup();
    await hub.screens.show("board.html", "<p>step 1</p>", undefined, { wait: false });
    const id = hub.screens.current()!.id;
    const r = hub.screens.update("board.html", "<p>step 2</p>");
    expect(r).toMatchObject({ ok: true, card: { id, file: "board.html", rev: 1 } });
    expect(hub.screens.html(id)).toBe("<p>step 2</p>");
    expect(hub.screens.history().filter((c) => c.file === "board.html")).toHaveLength(1);
    expect(hub.screens.history()[0]!.rev).toBe(1);
    const last = got.filter((m) => m.type === "screen").at(-1) as Extract<ServerMsg, { type: "screen" }>;
    expect(last.screen).toMatchObject({ id, rev: 1 });
    expect(hub.screens.update("board.html", "<p>3</p>")).toMatchObject({ ok: true, card: { rev: 2 } });
  });

  it("works on a blocking screen too, which keeps waiting", async () => {
    const { hub, t } = setup();
    const answer = hub.screens.show("q.html", "<p>a</p>");
    expect(hub.screens.update("q.html", "<p>b</p>").ok).toBe(true);
    hub.handle(t, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["x"] } });
    expect(await answer).toMatchObject({ status: "sent", file: "q.html", result: { choices: ["x"] } });
  });

  it("refuses a file that is not the open screen, or when none is open", async () => {
    const { hub, files } = setup();
    expect(hub.screens.update("board.html", "<p>x</p>")).toEqual({ ok: false, error: "no screen is open; show one first" });
    await hub.screens.show("board.html", "<p>x</p>", undefined, { wait: false });
    expect(hub.screens.update("other.html", "<p>x</p>")).toEqual({ ok: false, error: "other.html is not an open screen; open: board.html" });
    expect(readFileSync(`${files.content}/board.html`, "utf8")).toBe("<p>x</p>");
  });

  it("the update_screen tool refuses vc's own contract- and compare- screens, as show_screen does", async () => {
    const { hub, files } = setup();
    type ToolResult = { content: { text: string }[]; isError?: boolean };
    const server = showScreenServer(hub.screens);
    const tools = (server.instance as unknown as { _registeredTools: Record<string, { handler: (args: unknown, extra: unknown) => Promise<ToolResult> }> })._registeredTools;
    const update = (file: string, html: string) => tools["update_screen"]!.handler({ file, html }, {});
    for (const file of ["contract-layout.html", "compare-layout-1.html"]) {
      // vc writes these itself; a broker show stands in for that here.
      await hub.screens.show(file, "<p>vc's own</p>", undefined, { wait: false });
      const r = await update(file, "<p>Approve means something else</p>");
      expect(r.isError).toBe(true);
      expect(r.content[0]!.text).toMatch(/vc's own screen/);
      expect(readFileSync(`${files.content}/${file}`, "utf8")).toBe("<p>vc's own</p>");
    }
    await hub.screens.show("board.html", "<p>x</p>", undefined, { wait: false });
    expect((await update("board.html", "<p>y</p>")).isError).toBeUndefined();
  });
});
