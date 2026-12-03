import { readFileSync, statSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Hub, shellQuote, type AgentLike, type Client } from "../../server/hub.js";
import type { ServerMsg } from "../../server/protocol.js";
import { SessionFiles } from "../../server/session-files.js";
import { FakeClock, tempDir } from "./helpers.js";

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
    expect(hello.screen?.file).toBe("s.html");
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

  it("a second show_screen supersedes the first", async () => {
    const { hub } = setup();
    const first = hub.screens.show("a.html", "<p>a</p>");
    const second = hub.screens.show("b.html", "<p>b</p>");
    expect(await first).toEqual({ status: "superseded", file: "a.html" });
    expect(hub.screens.current()).toMatchObject({ file: "b.html", index: 2, total: 2 });
    hub.screens.cancel();
    expect(await second).toMatchObject({ status: "cancelled" });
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

  it("before any turn, hands back the original session", async () => {
    const { hub } = setup();
    hub.attachAgent({ sessionId: null, send: vi.fn(), interrupt: vi.fn(async () => {}), close: vi.fn() });
    const h = await hub.backToCli();
    expect(h.command).toContain("--resume 11111111-2222-3333-4444-555555555555");
    expect(h.originalId).toBeNull();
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

describe("server/hub.ts failed results", () => {
  const result = (over: Record<string, unknown>) => ({ type: "result", is_error: true, ...over }) as never;
  const notices = (got: ServerMsg[]) => got.filter((m) => m.type === "chat").map((m) => (m as { entry: { text: string } }).entry.text);

  it("a rejected token flips the badge to failed and says how to fix it (live Phase 5, 2026-12-03)", () => {
    const { hub } = setup();
    const a = tab();
    hub.connect(a);
    hub.setAuth("subscription");
    hub.onAgentMessage(result({ subtype: "success", result: "Not logged in · Please run /login" }));
    expect(a.got).toContainEqual({ type: "auth", auth: "failed" });
    expect(notices(a.got).at(-1)).toContain("claude setup-token");
    expect(notices(a.got).join("\n")).not.toContain("(success)");
  });

  it("other errors show their text; an interrupt says Stopped", () => {
    const { hub } = setup();
    const a = tab();
    hub.connect(a);
    hub.onAgentMessage(result({ subtype: "success", result: "Prompt is too long" }));
    hub.onAgentMessage(result({ subtype: "error_max_turns", errors: [] }));
    hub.onAgentMessage(result({ subtype: "error_during_execution", errors: ["aborted"] }));
    expect(notices(a.got).slice(-3)).toEqual(["The turn ended with an error: Prompt is too long", "The turn ended with an error (error_max_turns).", "Stopped."]);
    expect(a.got).not.toContainEqual({ type: "auth", auth: "failed" });
  });
});
