import { decisionLog } from "../../../src/server/decisions/decision-log.js";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Hub, type AgentLike, type Client, type SessionControl } from "../../../src/server/session/hub.js";
import { shellQuote } from "../../../src/server/util/shell-quote.js";
import { CAPS, type ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { FakeClock, tempDir } from "../helpers.js";

function setup(forkOf: string | null = "11111111-2222-3333-4444-555555555555") {
  const clock = new FakeClock();
  const files = new SessionFiles(tempDir(), "s1");
  const hub = new Hub({ files, context: { cwd: "/home/u/my repo-x", forkOf, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, clock, graceMs: 30_000 });
  return { hub, clock, files };
}

function tab(): Client & { got: ServerMsg[] } {
  const got: ServerMsg[] = [];
  return { got, send: (m) => got.push(m) };
}

const approval = (hub: Hub) =>
  hub.cards.canUseTool("Bash", { command: "rm -rf build" }, { signal: new AbortController().signal, toolUseID: "t" } as never);

describe("server/hub.ts lifecycle", () => {
  it("WS close: after the grace period approvals are denied and the screen is cancelled", async () => {
    const { hub, clock } = setup();
    const a = tab();
    hub.connect(a);
    const pending = approval(hub);
    const screen = hub.screens.show("s.html", "<p>x</p>");
    hub.disconnect(a);
    clock.advance(29_999);
    expect(hub.cards.cards()).toHaveLength(1);
    clock.advance(1);
    expect(await pending).toMatchObject({ behavior: "deny" });
    expect(await screen).toMatchObject({ status: "cancelled" });
  });

  it("a reconnecting tab gets pending cards and the screen replayed", () => {
    const { hub, clock } = setup();
    const a = tab();
    hub.connect(a);
    void approval(hub);
    void hub.screens.show("s.html", "<p>x</p>");
    hub.disconnect(a);
    clock.advance(10_000);
    const b = tab();
    hub.connect(b);
    clock.advance(60_000);
    const hello = b.got[0] as Extract<ServerMsg, { type: "hello" }>;
    expect(hello.type).toBe("hello");
    expect(hello.cards).toHaveLength(1);
    expect(hello.openScreens.map((c) => c.file)).toEqual(["s.html"]);
    expect(hub.cards.cards()).toHaveLength(1);
  });

  it("two tabs: the first answer wins and both see the card close", async () => {
    const { hub } = setup();
    const a = tab();
    const b = tab();
    hub.connect(a);
    hub.connect(b);
    const pending = approval(hub);
    const id = hub.cards.cards()[0]!.id;
    hub.handle(a, { type: "answer", id, answer: { decision: "allow" } });
    hub.handle(b, { type: "answer", id, answer: { decision: "deny" } });
    expect(await pending).toMatchObject({ behavior: "allow" });
    for (const t of [a, b]) expect(t.got).toContainEqual({ type: "card-closed", id });
    expect(b.got.some((m) => m.type === "error")).toBe(false);
  });
});

describe("server/hub.ts screens", () => {
  it("Send resolves the full result shape and writes result.json 0600 without the key", async () => {
    const { hub, files } = setup();
    const a = tab();
    hub.connect(a);
    const shown = hub.screens.show("layout.html", "<p>x</p>");
    const id = hub.screens.current()!.id;
    const result = { choices: ["b"], fields: { name: "Ada" }, ranks: { prio: ["x", "y"] }, sliders: { size: 3 }, comments: [{ selector: "#hdr", note: "taller" }], message: "go" };
    hub.handle(a, { type: "screen-event", id, event: { type: "click", choice: "b" } });
    hub.handle(a, { type: "screen-submit", id, result });
    expect(await shown).toEqual({ status: "sent", file: "layout.html", result });
    expect(statSync(files.resultPath).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(readFileSync(files.resultPath, "utf8"));
    expect(saved).toMatchObject({ screen: "layout.html", ...result });
    expect(statSync(files.dir + "/events").mode & 0o777).toBe(0o600);
    expect(statSync(files.content + "/layout.html").mode & 0o777).toBe(0o600);
  });

  it("two sends give two results.jsonl lines, and result.json holds the second", async () => {
    const { hub, files } = setup();
    const a = tab();
    hub.connect(a);
    for (const [file, pick] of [["a.html", "x"], ["b.html", "y"]] as const) {
      const shown = hub.screens.show(file, "<p>x</p>");
      hub.handle(a, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: [pick] } });
      await shown;
    }
    const lines = readFileSync(files.dir + "/results.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => l.choices)).toEqual([["x"], ["y"]]);
    expect(JSON.parse(readFileSync(files.resultPath, "utf8"))).toMatchObject({ screen: "b.html", choices: ["y"] });
    expect(statSync(files.dir + "/results.jsonl").mode & 0o777).toBe(0o600);
  });

  it("each pick line carries titles, the recommendation, whether it was followed and the HEAD at show time", async () => {
    const files = new SessionFiles(tempDir(), "s1");
    let sha = "1111111111111111111111111111111111111111";
    const hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, headSha: async () => sha });
    const a = tab();
    hub.connect(a);
    const first = hub.screens.show("a.html", "<p>a</p>");
    await Promise.resolve();
    // HEAD moves after the screen was shown: the line keeps the commit the pick was made against.
    sha = "2222222222222222222222222222222222222222";
    hub.handle(a, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["a"], recommended: ["b"], labels: { a: "Sidebar", b: "Toolbar" }, message: "why" } });
    expect(await first).toMatchObject({ status: "sent", result: { labels: { a: "Sidebar", b: "Toolbar" }, recommended: ["b"] } });
    const second = hub.screens.show("b.html", "<p>b</p>");
    await Promise.resolve();
    hub.handle(a, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["b"], recommended: ["b"], labels: { b: "Toolbar" } } });
    await second;
    const lines = readFileSync(files.dir + "/results.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.screen)).toEqual(["a.html", "b.html"]);
    expect(lines[0]).toMatchObject({ labels: { a: "Sidebar", b: "Toolbar" }, recommended: ["b"], followedRecommendation: false, head: "1111111111111111111111111111111111111111" });
    expect(lines[1]).toMatchObject({ followedRecommendation: true, head: "2222222222222222222222222222222222222222" });
    const md = readFileSync(files.dir + "/decisions.md", "utf8");
    expect(md).toContain("## 1. a.html");
    expect(md).toContain("(**overridden**)");
    expect(md).toContain("## 2. b.html");
  });

  it("a pick sent before HEAD was read logs head null", async () => {
    const files = new SessionFiles(tempDir(), "s1");
    const hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, headSha: () => new Promise(() => {}) });
    const a = tab();
    hub.connect(a);
    const shown = hub.screens.show("a.html", "<p>a</p>");
    hub.handle(a, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["a"] } });
    await shown;
    expect(JSON.parse(readFileSync(files.resultPath, "utf8"))).toMatchObject({ head: null, followedRecommendation: null });
  });

  it("a second show_screen supersedes the first", async () => {
    const { hub } = setup();
    const first = hub.screens.show("a.html", "<p>a</p>");
    const second = hub.screens.show("b.html", "<p>b</p>");
    expect(await first).toEqual({ status: "superseded", file: "a.html" });
    expect(hub.screens.current()).toMatchObject({ file: "b.html", index: 2, total: 2 });
    hub.screens.cancel("stopped");
    expect(await second).toMatchObject({ status: "cancelled" });
  });

  it("images pasted with Send reach the outcome but not results.jsonl; bad ones are refused", async () => {
    const { hub, files } = setup();
    const a = tab();
    hub.connect(a);
    const shown = hub.screens.show("a.html", "<p>a</p>");
    const id = hub.screens.current()!.id;
    hub.handle(a, { type: "screen-submit", id, result: { choices: ["a"] }, images: [{ mimeType: "text/plain", data: "QUJD" }] });
    expect(a.got.filter((m) => m.type === "error")).toHaveLength(1);
    expect(hub.screens.current()?.id).toBe(id);
    const images = [{ mimeType: "image/png", data: "iVBORw==" }];
    hub.handle(a, { type: "screen-submit", id, result: { choices: ["a"] }, images });
    expect(await shown).toMatchObject({ status: "sent", images });
    expect(readFileSync(files.dir + "/results.jsonl", "utf8")).not.toContain("iVBORw");
  });

  it("oversize screen input is rejected and the screen keeps waiting", () => {
    const { hub } = setup();
    const a = tab();
    hub.connect(a);
    void hub.screens.show("a.html", "<p>a</p>");
    const id = hub.screens.current()!.id;
    hub.handle(a, { type: "screen-submit", id, result: { choices: Array.from({ length: 51 }, () => "x") } });
    hub.handle(a, { type: "screen-submit", id, result: { fields: { f: "x".repeat(2001) } } });
    expect(a.got.filter((m) => m.type === "error")).toHaveLength(2);
    expect(hub.screens.current()?.id).toBe(id);
  });

  it("never overwrites a screen file", () => {
    const { hub } = setup();
    void hub.screens.show("a.html", "<p>a</p>");
    expect(() => hub.screens.show("a.html", "<p>b</p>")).toThrow(/never overwritten/);
    expect(() => hub.screens.show("../x.html", "<p>b</p>")).toThrow();
  });
});

describe("server/hub.ts Back to CLI", () => {
  it("denies and cancels pending items and interrupts before returning the command", async () => {
    const { hub } = setup();
    const order: string[] = [];
    const agent: AgentLike = {
      sessionId: "99999999-8888-7777-6666-555555555555",
      send: () => {},
      interrupt: async () => {
        order.push("interrupt");
      },
      close: () => order.push("close"),
    };
    hub.attachAgent(agent);
    const pending = approval(hub);
    const screen = hub.screens.show("s.html", "<p>x</p>");
    const handover = await hub.backToCli();
    order.push("returned");
    expect(await pending).toMatchObject({ behavior: "deny" });
    expect(await screen).toMatchObject({ status: "cancelled" });
    expect(order).toEqual(["interrupt", "close", "returned"]);
    expect(handover.command).toBe("cd '/home/u/my repo-x' && claude --resume 99999999-8888-7777-6666-555555555555");
    expect(handover.originalId).toBe("11111111-2222-3333-4444-555555555555");
  });

  it("is handing over while Claude Code closes, so its exit prints no resume hint", async () => {
    const { hub } = setup();
    let during: boolean | null = null;
    hub.attachAgent({
      sessionId: "99999999-8888-7777-6666-555555555555",
      send: () => {},
      interrupt: async () => {},
      close: () => {
        during = hub.isHandingOver;
      },
    });
    expect(hub.isHandingOver).toBe(false);
    await hub.backToCli();
    expect(during).toBe(true);
    expect(hub.isHandingOver).toBe(true);
  });

  it("before any turn, hands back the original session", async () => {
    const { hub } = setup();
    hub.attachAgent({ sessionId: null, send: vi.fn(), interrupt: vi.fn(async () => {}), close: vi.fn() });
    const h = await hub.backToCli();
    expect(h.command).toContain("--resume 11111111-2222-3333-4444-555555555555");
    expect(h.originalId).toBeNull();
  });

  it("interrupt during a turn denies open cards and interrupts the agent; when idle it does nothing", async () => {
    const { hub } = setup();
    const a = tab();
    hub.connect(a);
    const interrupt = vi.fn(async () => {});
    hub.attachAgent({ sessionId: null, send: vi.fn(), interrupt, close: vi.fn() });
    hub.handle(a, { type: "interrupt" });
    expect(interrupt).not.toHaveBeenCalled();

    hub.setBusy(true);
    const pending = approval(hub);
    hub.handle(a, { type: "interrupt" });
    expect(interrupt).toHaveBeenCalledOnce();
    expect(await pending).toMatchObject({ behavior: "deny" });
  });

  it("started from the Claude app: opens its resume link after Claude Code closed, and keeps the terminal command", async () => {
    const files = new SessionFiles(tempDir(), "s1");
    const order: string[] = [];
    const openApp = vi.fn(async (url: string) => {
      order.push(`open ${url}`);
      return true;
    });
    const hub = new Hub({
      files,
      context: { cwd: "/home/u/r", forkOf: "11111111-2222-3333-4444-555555555555", sessionId: null, returnTo: "desktop" },
      screenUrl: (id) => `/cap/c/${id}`,
      openApp,
    });
    const a = tab();
    hub.connect(a);
    hub.attachAgent({ sessionId: "99999999-8888-7777-6666-555555555555", send: vi.fn(), interrupt: vi.fn(async () => {}), close: () => order.push("close") });
    const h = await hub.backToCli();
    expect(order).toEqual(["close", "open claude://resume?session=99999999-8888-7777-6666-555555555555"]);
    expect(h).toMatchObject({ returnTo: "desktop", appUrl: "claude://resume?session=99999999-8888-7777-6666-555555555555", openedApp: true });
    expect(h.command).toBe("cd /home/u/r && claude --resume 99999999-8888-7777-6666-555555555555");
    expect(a.got.at(-1)).toMatchObject({ type: "handover", handover: { openedApp: true } });
  });

  it("started from the Claude app: a failed open still hands over, with openedApp false", async () => {
    const hub = new Hub({
      files: new SessionFiles(tempDir(), "s1"),
      context: { cwd: "/r", forkOf: "11111111-2222-3333-4444-555555555555", sessionId: null, returnTo: "desktop" },
      screenUrl: (id) => `/cap/c/${id}`,
      openApp: async () => {
        throw new Error("no xdg-open");
      },
    });
    hub.attachAgent({ sessionId: null, send: vi.fn(), interrupt: vi.fn(async () => {}), close: vi.fn() });
    const h = await hub.backToCli();
    expect(h).toMatchObject({ returnTo: "desktop", appUrl: "claude://resume?session=11111111-2222-3333-4444-555555555555", openedApp: false });
  });

  it("started from a terminal: never opens the app", async () => {
    const openApp = vi.fn(async () => true);
    const hub = new Hub({ files: new SessionFiles(tempDir(), "s1"), context: { cwd: "/r", forkOf: "11111111-2222-3333-4444-555555555555", sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, openApp });
    hub.attachAgent({ sessionId: null, send: vi.fn(), interrupt: vi.fn(async () => {}), close: vi.fn() });
    const h = await hub.backToCli();
    expect(openApp).not.toHaveBeenCalled();
    expect(h).toMatchObject({ returnTo: "cli", openedApp: false });
  });

  it("vc ran a copy: Back returns to the original, writes the hand-back note and opens the original in place", async () => {
    const files = new SessionFiles(tempDir(), "s1");
    const order: string[] = [];
    const ORIG = "11111111-2222-3333-4444-555555555555";
    const COPY = "99999999-8888-7777-6666-555555555555";
    const hub = new Hub({
      files,
      context: { cwd: "/r", forkOf: ORIG, sessionId: null, returnTo: "desktop", origin: ORIG },
      originApp: { sessionId: ORIG, url: `claude://code/continue?session=local_${ORIG}` },
      screenUrl: (id) => `/cap/c/${id}`,
      openApp: async (url) => {
        order.push(`open ${url}`);
        return true;
      },
    });
    hub.attachAgent({ sessionId: COPY, send: vi.fn(), interrupt: vi.fn(async () => {}), close: () => order.push("close") });
    void hub.screens.show("layout.html", "<p>x</p>");
    const h = await hub.backToCli();
    expect(order).toEqual(["close", `open claude://code/continue?session=local_${ORIG}`]);
    expect(h).toMatchObject({ sessionId: ORIG, toOriginal: true, copyId: COPY, originalId: null, openedApp: true });
    expect(h.command).toBe(`cd /r && claude --resume ${ORIG}`);
    expect(h.handback?.path).toBe(join(files.dir, "handback.md"));
    expect(h.handback?.message).toContain(h.handback!.path);
    const note = readFileSync(h.handback!.path, "utf8");
    expect(note).toContain(`copy of session ${ORIG}`);
    expect(note).toContain(`Copy session: ${COPY}`);
    expect(note).toContain("Screens shown: layout.html");
    expect(statSync(h.handback!.path).mode & 0o777).toBe(0o600);
  });

  it("vc ran a copy and --back-to copy: hands over the copy as before, with no note", async () => {
    const files = new SessionFiles(tempDir(), "s1");
    const ORIG = "11111111-2222-3333-4444-555555555555";
    const hub = new Hub({ files, context: { cwd: "/r", forkOf: ORIG, sessionId: null, origin: ORIG }, backTo: "copy", screenUrl: (id) => `/cap/c/${id}` });
    hub.attachAgent({ sessionId: "99999999-8888-7777-6666-555555555555", send: vi.fn(), interrupt: vi.fn(async () => {}), close: vi.fn() });
    const h = await hub.backToCli();
    expect(h).toMatchObject({ sessionId: "99999999-8888-7777-6666-555555555555", toOriginal: false, copyId: null, handback: null, originalId: ORIG });
    expect(existsSync(join(files.dir, "handback.md"))).toBe(false);
  });

  it("vc ran a copy but no turn yet: back to the original with no copy and no note", async () => {
    const files = new SessionFiles(tempDir(), "s1");
    const ORIG = "11111111-2222-3333-4444-555555555555";
    const hub = new Hub({ files, context: { cwd: "/r", forkOf: ORIG, sessionId: null, returnTo: "desktop", origin: ORIG }, screenUrl: (id) => `/cap/c/${id}` });
    hub.attachAgent({ sessionId: null, send: vi.fn(), interrupt: vi.fn(async () => {}), close: vi.fn() });
    const h = await hub.backToCli();
    expect(h).toMatchObject({ sessionId: ORIG, toOriginal: true, copyId: null, handback: null, appUrl: `claude://resume?session=${ORIG}` });
  });

  it("after hand-over, messages are refused", async () => {
    const { hub } = setup();
    const a = tab();
    hub.connect(a);
    await hub.backToCli();
    hub.handle(a, { type: "send", text: "hi" });
    expect(a.got.at(-1)).toEqual({ type: "error", message: "This session has stopped." });
  });
});

describe("server/hub.ts shellQuote", () => {
  it("quotes paths with spaces and quotes", () => {
    expect(shellQuote("/a/b-c")).toBe("/a/b-c");
    expect(shellQuote("/a b/it's")).toBe(`'/a b/it'\\''s'`);
  });
});

const chunkOf = (m: ServerMsg) => (m.type === "agui" ? (m.chunk as { type: string; [k: string]: unknown }) : null);
const chunks = (got: ServerMsg[]) => got.map(chunkOf).filter((c): c is NonNullable<typeof c> => c !== null);
const snapshots = (got: ServerMsg[]) => chunks(got).filter((c) => c.type === "MESSAGES_SNAPSHOT");
type Msg = { role: string; parts: { type: string; content?: string }[]; metadata?: Record<string, unknown> };
const texts = (messages: unknown) => (messages as Msg[]).map((m) => `${m.role}:${m.parts.map((p) => p.content ?? p.type).join("")}`);
const runError = (over: Record<string, unknown>) => ({ type: "RUN_ERROR", message: "", timestamp: 1, ...over }) as never;

function withAgent(hub: Hub) {
  const sent: { text: string; runId?: string }[] = [];
  hub.attachAgent({ sessionId: null, send: (text, runId) => void sent.push({ text, runId }), interrupt: async () => {}, close: () => {} });
  return sent;
}

describe("server/hub.ts failed runs", () => {
  const notices = (got: ServerMsg[]) => {
    const last = snapshots(got).at(-1);
    return (last?.messages as Msg[]).filter((m) => m.metadata?.vcNotice).map((m) => m.parts[0]!.content);
  };

  it("a rejected token flips the badge to failed and says how to fix it (live Phase 5, 2026-12-03)", () => {
    const { hub } = setup();
    const a = tab();
    hub.connect(a);
    hub.setAuth("subscription");
    hub.onAgentChunk(runError({ message: "Not logged in · Please run /login", code: "error_result" }));
    const failed = a.got.find((m) => m.type === "auth" && m.auth === "failed") as Extract<ServerMsg, { type: "auth" }>;
    expect(failed.error).toContain("claude setup-token");
    expect(notices(a.got).at(-1)).toBe(failed.error);
  });

  it("the failure text rides with auth and in a later hello; a good start clears it", () => {
    const { hub } = setup();
    hub.setAuth("failed", "Claude Code would bill an API key.");
    const late = tab();
    hub.connect(late);
    expect(late.got[0]).toMatchObject({ type: "hello", auth: "failed", authError: "Claude Code would bill an API key." });
    hub.setAuth("subscription", "ignored");
    expect(late.got.at(-1)).toEqual({ type: "auth", auth: "subscription" });
    const next = tab();
    hub.connect(next);
    expect(next.got[0]).not.toHaveProperty("authError");
  });

  it("other errors show their text; an interrupt says Stopped", () => {
    const { hub } = setup();
    const a = tab();
    hub.connect(a);
    hub.onAgentChunk(runError({ message: "Prompt is too long", code: "error_result" }));
    hub.onAgentChunk(runError({ message: "aborted", code: "error_during_execution" }));
    expect(notices(a.got)).toEqual(["The turn ended with an error: Prompt is too long", "Stopped."]);
    expect(a.got.some((m) => m.type === "auth" && m.auth === "failed")).toBe(false);
  });

  it("the agent stopping adds no second notice", () => {
    const { hub } = setup();
    const a = tab();
    hub.connect(a);
    hub.onAgentChunk(runError({ message: "Claude Code stopped.", code: "agent_stopped" }));
    expect(snapshots(a.got)).toHaveLength(0);
  });
});

describe("server/hub.ts chat over AG-UI", () => {
  it("a send puts the user message in a snapshot to every tab, then reaches the agent with the client runId", () => {
    const { hub } = setup();
    const sent = withAgent(hub);
    const a = tab();
    const b = tab();
    hub.connect(a);
    hub.connect(b);
    hub.handle(a, { type: "send", text: "hello", runId: "run-1" });
    for (const t of [a, b]) expect(texts(snapshots(t.got).at(-1)!.messages)).toEqual(["user:hello"]);
    expect(sent).toEqual([{ text: "hello", runId: "run-1" }]);
    expect(b.got).toContainEqual({ type: "busy", busy: true });
  });

  it("a send or ! command to a closed agent is refused with an error: no message, no busy", () => {
    const { hub } = setup();
    const send = vi.fn();
    hub.attachAgent({ sessionId: null, isClosed: true, send, interrupt: async () => {}, close: () => {} });
    const a = tab();
    hub.connect(a);
    hub.handle(a, { type: "send", text: "hello" });
    hub.handle(a, { type: "bash", command: "ls" });
    expect(a.got.filter((m) => m.type === "error")).toHaveLength(2);
    expect(a.got[a.got.length - 1]).toMatchObject({ type: "error", message: expect.stringContaining("Claude Code has stopped") });
    expect(send).not.toHaveBeenCalled();
    expect(snapshots(a.got)).toHaveLength(0);
    expect(a.got).not.toContainEqual({ type: "busy", busy: true });
  });

  it("when agent.send throws, the transcript stays unchanged and busy stays off", () => {
    const { hub } = setup();
    hub.attachAgent({ sessionId: null, send: () => { throw new Error("the agent has stopped"); }, interrupt: async () => {}, close: () => {} });
    const a = tab();
    hub.connect(a);
    expect(() => hub.handle(a, { type: "send", text: "hello" })).toThrow("the agent has stopped");
    expect(snapshots(a.got)).toHaveLength(0);
    expect(a.got).not.toContainEqual({ type: "busy", busy: true });
  });

  it("an unsafe runId is dropped, so the agent makes its own", () => {
    const { hub } = setup();
    const sent = withAgent(hub);
    const a = tab();
    hub.connect(a);
    hub.handle(a, { type: "send", text: "x", runId: "bad id\n" });
    expect(sent[0]!.runId).toBeUndefined();
  });

  it("a tab that joins mid-turn gets the transcript so far in hello, then the live chunks", () => {
    const { hub } = setup();
    withAgent(hub);
    const a = tab();
    hub.connect(a);
    hub.handle(a, { type: "send", text: "hi" });
    hub.onAgentChunk({ type: "RUN_STARTED", runId: "r", threadId: hub.threadId, timestamp: 1 } as never);
    hub.onAgentChunk({ type: "TEXT_MESSAGE_START", messageId: "m1", role: "assistant", timestamp: 1 } as never);
    hub.onAgentChunk({ type: "TEXT_MESSAGE_CONTENT", messageId: "m1", delta: "Hel", timestamp: 1 } as never);
    const b = tab();
    hub.connect(b);
    const hello = b.got[0] as Extract<ServerMsg, { type: "hello" }>;
    expect(hello.threadId).toBe(hub.threadId);
    expect(texts(hello.messages)).toEqual(["user:hi", "assistant:Hel"]);
    hub.onAgentChunk({ type: "TEXT_MESSAGE_CONTENT", messageId: "m1", delta: "lo", timestamp: 1 } as never);
    expect(chunks(b.got).at(-1)).toMatchObject({ type: "TEXT_MESSAGE_CONTENT", delta: "lo" });
  });

  it("a large tool result is cut in the broadcast and in the snapshot", () => {
    const { hub } = setup();
    withAgent(hub);
    const a = tab();
    hub.connect(a);
    hub.handle(a, { type: "send", text: "go" });
    const big = "x".repeat(CAPS.value * 3);
    hub.onAgentChunk({ type: "RUN_STARTED", runId: "r", threadId: hub.threadId, timestamp: 1 } as never);
    hub.onAgentChunk({ type: "TOOL_CALL_START", toolCallId: "t1", toolCallName: "Bash", timestamp: 1 } as never);
    hub.onAgentChunk({ type: "TOOL_CALL_END", toolCallId: "t1", toolCallName: "Bash", input: { command: "cat big" }, timestamp: 1 } as never);
    hub.onAgentChunk({ type: "TOOL_CALL_RESULT", toolCallId: "t1", messageId: "r1", content: big, timestamp: 1 } as never);
    const live = chunks(a.got).find((c) => c.type === "TOOL_CALL_RESULT")!;
    expect((live.content as string).length).toBeLessThanOrEqual(CAPS.value + 1);
    const late = tab();
    hub.connect(late);
    const json = JSON.stringify((late.got[0] as Extract<ServerMsg, { type: "hello" }>).messages);
    expect(json).not.toContain(big);
    expect(json).toContain("x".repeat(100));
  });

  it("a notice keeps its place in the transcript order", () => {
    const { hub } = setup();
    withAgent(hub);
    const a = tab();
    hub.connect(a);
    hub.handle(a, { type: "send", text: "first" });
    hub.notice("Stopped.");
    hub.handle(a, { type: "send", text: "second" });
    expect(texts(snapshots(a.got).at(-1)!.messages)).toEqual(["user:first", "system:Stopped.", "user:second"]);
  });
});

describe("server/hub.ts resume", () => {
  const ID = "11111111-2222-3333-4444-555555555555";
  function running() {
    const files = new SessionFiles(tempDir(), "s1");
    const switches: unknown[] = [];
    let finish: () => void = () => {};
    const hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: ID }, screenUrl: (id) => `/cap/c/${id}` });
    hub.configure({
      onSwitch: (t) => {
        switches.push(t);
        return new Promise<void>((r) => (finish = r));
      },
    });
    const agent: AgentLike = { send: () => {}, interrupt: async () => {}, close: () => {}, sessionId: ID, isClosed: false };
    hub.attachAgent(agent);
    return { hub, switches, done: () => finish() };
  }

  it("resume while the session runs is rejected", () => {
    const { hub, switches } = running();
    const a = tab();
    hub.connect(a);
    hub.handle(a, { type: "resume-session" });
    return new Promise<void>((r) => setTimeout(r, 0)).then(() => {
      expect(switches).toHaveLength(0);
      expect(a.got.at(-1)).toMatchObject({ type: "error", message: expect.stringMatching(/still running/) });
    });
  });

  it("after Claude Code stopped: tabs get resumable, a resume switches in place once, a second click is a no-op", async () => {
    const { hub, switches, done } = running();
    const a = tab();
    hub.connect(a);
    hub.stop();
    expect(a.got.at(-1)).toEqual({ type: "server-stopped", resumable: true });
    const b = tab();
    hub.connect(b);
    expect(b.got[0]).toMatchObject({ type: "hello", stopped: true, resumable: true });
    hub.handle(a, { type: "resume-session" });
    hub.handle(b, { type: "resume-session" });
    await new Promise((r) => setTimeout(r, 0));
    expect(switches).toEqual([{ kind: "resume", sessionId: ID, before: expect.any(Array) }]);
    done();
  });

  it("when vc itself stops, nothing is resumable", () => {
    const { hub } = running();
    const a = tab();
    hub.connect(a);
    hub.stop();
    hub.stop(true);
    expect(a.got.at(-1)).toEqual({ type: "server-stopped", resumable: false });
    const b = tab();
    hub.connect(b);
    expect(b.got[0]).toMatchObject({ type: "hello", resumable: false });
  });
});

describe("server/hub.ts session menu", () => {
  const MODELS = [
    { value: "default", displayName: "Default", description: "", resolvedModel: "claude-opus-5-5", efforts: ["low", "medium", "high", "max"] as const },
    { value: "sonnet", displayName: "Sonnet", description: "", resolvedModel: null, efforts: ["low", "medium"] as const },
  ].map((m) => ({ ...m, efforts: [...m.efforts] }));

  function withControl(over: Partial<SessionControl> = {}) {
    const files = new SessionFiles(tempDir(), "s1");
    const hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, settings: { mode: "plan" } });
    const calls: unknown[][] = [];
    const control: SessionControl = {
      setModel: async (m) => void calls.push(["model", m]),
      setMode: async (m) => {
        calls.push(["mode", m]);
        return m;
      },
      setEffort: async (e) => void calls.push(["effort", e]),
      models: async () => MODELS,
      ...over,
    };
    const agent: AgentLike = { send: () => {}, interrupt: async () => {}, close: () => {}, sessionId: null, isClosed: false, control };
    hub.attachAgent(agent);
    const a = tab();
    hub.connect(a);
    return { hub, a, calls, agent };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const lastSettings = (a: ReturnType<typeof tab>) => (a.got.filter((m) => m.type === "session-settings").at(-1) as Extract<ServerMsg, { type: "session-settings" }>)?.settings;

  it("hello carries the starting values; the models load when the agent attaches", async () => {
    const { a } = withControl();
    await flush();
    expect(a.got[0]).toMatchObject({ type: "hello", settings: { model: null, effort: null, mode: "plan" } });
  });

  it("applies a known model, a mode and an effort the model takes, and broadcasts the values in effect", async () => {
    const { hub, a, calls } = withControl({ setMode: async () => "default" });
    await flush();
    hub.handle(a, { type: "set-model", model: "sonnet" });
    await flush();
    hub.handle(a, { type: "set-effort", effort: "medium" });
    await flush();
    hub.handle(a, { type: "set-mode", mode: "acceptEdits" });
    await flush();
    expect(calls).toEqual([["model", "sonnet"], ["effort", "medium"]]);
    // The SDK answered with another mode than asked: the menu shows the one in effect.
    expect(lastSettings(a)).toMatchObject({ model: "sonnet", effort: "medium", mode: "default" });
    hub.handle(a, { type: "set-model", model: null });
    await flush();
    expect(calls.at(-1)).toEqual(["model", null]);
  });

  it("rejects an unknown model, bypassPermissions, and an effort the model does not take", async () => {
    const { hub, a, calls } = withControl();
    await flush();
    const send = async (m: Parameters<Hub["handle"]>[1]) => {
      hub.handle(a, m);
      await flush();
    };
    await send({ type: "set-model", model: "gpt-9" });
    await send({ type: "set-mode", mode: "bypassPermissions" });
    await send({ type: "set-mode", mode: "dontAsk" });
    await send({ type: "set-model", model: "sonnet" });
    await send({ type: "set-effort", effort: "high" });
    await send({ type: "set-effort", effort: "ultra" });
    expect(calls).toEqual([["model", "sonnet"]]);
    const errors = a.got.filter((m) => m.type === "error").map((m) => (m as { message: string }).message);
    expect(errors).toEqual([
      expect.stringMatching(/Unknown model/),
      expect.stringMatching(/mode must be one of/),
      expect.stringMatching(/mode must be one of/),
      expect.stringMatching(/does not take effort high/),
      expect.stringMatching(/effort must be one of/),
    ]);
    expect(lastSettings(a)).toMatchObject({ model: "sonnet", effort: null, mode: "plan" });
  });

  it("when the SDK refuses, every tab gets the previous values back", async () => {
    const { hub, a } = withControl({
      setModel: async () => {
        throw new Error("model not available on your plan");
      },
    });
    await flush();
    hub.handle(a, { type: "set-model", model: "sonnet" });
    await flush();
    expect(lastSettings(a)).toMatchObject({ model: null, mode: "plan" });
    expect(a.got.at(-1)).toEqual({ type: "error", message: "model not available on your plan" });
  });

  it("the values survive a reset, so the next session starts with them", async () => {
    const { hub, a } = withControl();
    await flush();
    hub.handle(a, { type: "set-model", model: "sonnet" });
    await flush();
    hub.reset({ cwd: "/repo", forkOf: null, sessionId: null });
    expect(hub.sessionSettings()).toMatchObject({ model: "sonnet", mode: "plan" });
  });

  it("is refused while the session is stopped", async () => {
    const { hub, a, calls } = withControl();
    await flush();
    hub.stop();
    hub.handle(a, { type: "set-mode", mode: "auto" });
    await flush();
    expect(calls).toEqual([]);
    expect(a.got.at(-1)).toMatchObject({ type: "error", message: expect.stringMatching(/stopped/) });
  });
});

describe("server/hub.ts mixed-pick gate", () => {
  const S = "aaaaaaaa-2222-3333-4444-555555555555";
  const OLD = "bbbbbbbb-2222-3333-4444-555555555555";
  const NEW = "cccccccc-2222-3333-4444-555555555555";

  function gate() {
    const project = realpathSync(tempDir());
    // The artifact root sits inside the project here, as a repo-local cache would.
    const files = new SessionFiles(join(project, ".cache", "artifacts"), "s1");
    const hub = new Hub({ files, context: { cwd: project, forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}` });
    hub.setContext({ sessionId: S });
    const edit = (file: string, toolName = "Edit") => hub.onBeforeEdit({ toolName, toolInput: { file_path: file } });
    const denied = (out: ReturnType<Hub["onBeforeEdit"]>) => (out.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision === "deny";
    return { hub, files, project, edit, denied };
  }

  it("denies a project edit after a mixed pick, and sees lines appended after start", () => {
    const { hub, files, project, edit, denied } = gate();
    expect(edit(join(project, "src", "a.ts"))).toEqual({});
    files.writeResult({ screen: "layout.html", choices: ["b"], mix: { header: "c" } });
    const out = edit(join(project, "src", "a.ts"));
    expect(denied(out)).toBe(true);
    expect((out.hookSpecificOutput as { permissionDecisionReason: string }).permissionDecisionReason).toContain("layout-v2.html");
    expect(denied(edit("src/a.ts", "Write"))).toBe(true);
    expect(denied(hub.onBeforeEdit({ toolName: "NotebookEdit", toolInput: { notebook_path: join(project, "n.ipynb") } }))).toBe(true);
  });

  it("denies a Bash command that writes a project file, and lets other commands through", () => {
    const { hub, files, project, denied } = gate();
    const bash = (command: string) => hub.onBeforeEdit({ toolName: "Bash", toolInput: { command } });
    expect(bash("cat > src/a.ts <<'EOF'\nx\nEOF")).toEqual({});
    files.writeResult({ screen: "layout.html", choices: ["b"], mix: { header: "c" } });
    expect(denied(bash("cat > src/a.ts <<'EOF'\nx\nEOF"))).toBe(true);
    expect(denied(bash(`sed -i 's/a/b/' ${join(project, "a.ts")}`))).toBe(true);
    expect(denied(bash("git apply fix.patch"))).toBe(true);
    expect(bash("ls src && npm test 2>&1")).toEqual({});
    expect(bash(`echo x > ${join(project, "..", "elsewhere.txt")}`)).toEqual({});
    expect(bash(`echo x > ${join(files.dir, "notes.md")}`)).toEqual({});
    expect(hub.onBeforeEdit({ toolName: "Bash", toolInput: {} })).toEqual({});
  });

  it("a results line with no session counts for the gate", () => {
    const { project, files, edit, denied } = gate();
    mkdirSync(files.dir, { recursive: true });
    appendFileSync(join(files.dir, "results.jsonl"), JSON.stringify({ screen: "layout.html", choices: ["b"], mix: { header: "c" } }) + "\n");
    expect(denied(edit(join(project, "a.ts")))).toBe(true);
  });

  it("lets edits outside the project and in the artifact root through", () => {
    const { files, project, edit } = gate();
    files.writeResult({ screen: "layout.html", choices: ["b"], mix: { header: "c" } });
    expect(edit(join(files.dir, "notes.md"))).toEqual({});
    expect(edit(join(project, "..", "elsewhere.ts"))).toEqual({});
  });

  it("clears once the combined -v2 is sent plainly", () => {
    const { files, project, edit } = gate();
    files.writeResult({ screen: "layout.html", choices: ["b"], mix: { header: "c" } });
    files.writeResult({ screen: "layout-v2.html", choices: ["b"] });
    expect(edit(join(project, "a.ts"))).toEqual({});
  });

  it("after a reset to another session the old mix no longer counts", () => {
    const { hub, files, project, edit, denied } = gate();
    files.writeResult({ screen: "layout.html", choices: ["b"], mix: { header: "c" } });
    expect(denied(edit(join(project, "a.ts")))).toBe(true);
    hub.reset({ cwd: project, forkOf: null, sessionId: NEW });
    expect(edit(join(project, "a.ts"))).toEqual({});
  });

  it("inherited lines of the session lineage count, and so do this run's lines of a lineage session", () => {
    const { hub, files, project, edit, denied } = gate();
    decisionLog(files).continue({ lineage: [OLD], inherited: [{ screen: "layout.html", choices: ["b"], mix: { header: "c" }, session: OLD }] });
    expect(denied(edit(join(project, "a.ts")))).toBe(true);
    decisionLog(files).reset();
    // A line this run wrote under the session it continued (before a switch back, say).
    files.session = OLD;
    files.writeResult({ screen: "nav.html", mix: { menu: "a" } });
    files.session = S;
    expect(edit(join(project, "a.ts"))).toEqual({});
    decisionLog(files).continue({ lineage: [OLD], inherited: [] });
    expect(denied(edit(join(project, "a.ts")))).toBe(true);
  });

  it("an internal error lets the edit through with a warning", () => {
    const { hub, files } = gate();
    files.writeResult({ screen: "layout.html", choices: ["b"], mix: { header: "c" } });
    const warn = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const bad = {
      get file_path(): string {
        throw new Error("boom");
      },
    };
    expect(hub.onBeforeEdit({ toolName: "Edit", toolInput: bad })).toEqual({});
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("boom"));
  });
});
