import { describe, expect, it } from "vitest";
import { ScreenBroker } from "../../../src/server/screens/show-screen.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import type { ScreenStatus, ServerMsg, SubagentInfo } from "../../../src/shared/protocol.js";
import { FakeClock, tempDir } from "../helpers.js";

const sub = (id: string, label = `agent ${id}`) => ({ kind: "subagent" as const, id, label });

function setup() {
  const files = new SessionFiles(tempDir(), "app");
  const closed: [string, ScreenStatus][] = [];
  let t = 1000;
  const broker = new ScreenBroker(files, { onScreen: () => {}, onClosed: (id, s) => void closed.push([id, s]) }, (id) => `/cap/c/${id}`, undefined, undefined, () => t++);
  return { files, broker, closed };
}

describe("ScreenBroker: the question inbox (D4)", () => {
  it("keeps one open screen per asker: a new show supersedes only that asker's", async () => {
    const { broker } = setup();
    const main1 = broker.show("m1.html", "m");
    const a1 = broker.show("a1.html", "a", undefined, { asker: sub("A") });
    const b1 = broker.show("b1.html", "b", undefined, { asker: sub("B") });
    expect(broker.openScreens().map((c) => c.file)).toEqual(["m1.html", "a1.html", "b1.html"]);
    void broker.show("a2.html", "a", undefined, { asker: sub("A") });
    expect(await a1).toEqual({ status: "superseded", file: "a1.html" });
    expect(broker.openScreens().map((c) => c.file)).toEqual(["m1.html", "b1.html", "a2.html"]);
    const [m, b] = broker.openScreens();
    expect(m!.asker).toEqual({ kind: "main" });
    expect(b!.asker).toEqual(sub("B"));
    expect(typeof b!.openedAt).toBe("number");
    // Answered out of order: each Send resolves its own screen.
    expect(broker.submit(b!.id, { choices: ["x"] })).toEqual({ ok: true });
    expect(await b1).toMatchObject({ status: "sent", file: "b1.html" });
    expect(broker.submit(m!.id, { choices: ["y"] })).toEqual({ ok: true });
    expect(await main1).toMatchObject({ status: "sent", file: "m1.html", result: { choices: ["y"] } });
    expect(broker.openScreens().map((c) => c.file)).toEqual(["a2.html"]);
  });

  it("refuses a 9th open screen without writing it; a same-asker replacement still goes", () => {
    const { broker, files } = setup();
    void broker.show("m.html", "m");
    for (let i = 1; i < 8; i++) void broker.show(`s${i}.html`, "s", undefined, { asker: sub(`t${i}`) });
    expect(() => broker.show("ninth.html", "x", undefined, { asker: sub("t9") })).toThrow("8 screens wait for the user; wait for an answer before showing more");
    expect(files.hasScreen("ninth.html")).toBe(false);
    void broker.show("m2.html", "m");
    expect(broker.openScreens()).toHaveLength(8);
  });

  it("update finds the open screen by file, whoever asked", () => {
    const { broker } = setup();
    void broker.show("m.html", "m");
    void broker.show("board.html", "b", undefined, { asker: sub("A"), wait: false });
    const r = broker.update("board.html", "<p>2</p>");
    expect(r).toMatchObject({ ok: true, card: { file: "board.html", rev: 1 } });
    expect(broker.update("gone.html", "x")).toEqual({ ok: false, error: "gone.html is not an open screen; open: m.html, board.html" });
  });

  it("cancel by asker, and keepDetached spares wait: false screens", async () => {
    const { broker } = setup();
    const m = broker.show("m.html", "m");
    const a = broker.show("a.html", "a", undefined, { asker: sub("A") });
    void broker.show("board.html", "b", undefined, { wait: false, asker: sub("B") });
    expect(broker.cancel("subagent-ended", { only: (x) => x.kind === "subagent" && x.id === "A" })).toBe(1);
    expect(await a).toEqual({ status: "cancelled", file: "a.html" });
    expect(broker.cancel("interrupt", { keepDetached: true })).toBe(1);
    expect(await m).toEqual({ status: "cancelled", file: "m.html" });
    expect(broker.openScreens().map((c) => c.file)).toEqual(["board.html"]);
  });
});

describe("Hub: subagent screens end with the subagent", () => {
  const info = (id: string, status: SubagentInfo["status"]): SubagentInfo => ({
    id,
    toolUseId: null,
    parentId: null,
    description: "Explore the header",
    agentType: "Explore",
    prompt: null,
    status,
    background: false,
    startedAt: 1,
    endedAt: null,
    tokens: null,
    toolUses: 0,
    summary: null,
    result: null,
    steps: [],
    droppedSteps: 0,
  });

  it("cancels a subagent's screens when it stops; Stop spares them and vc show's; hello lists every open one", async () => {
    const files = new SessionFiles(tempDir(), "app");
    const hub = new Hub({ files, context: { cwd: "/w", forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, clock: new FakeClock() });
    const got: ServerMsg[] = [];
    const t: Client = { send: (m) => void got.push(m) };
    hub.connect(t);
    hub.attachAgent({ send: () => {}, interrupt: async () => {}, close: () => {}, sessionId: "s1" });
    hub.updateSubagent(info("A", "running"));
    expect(hub.subagentLabel("A")).toBe("Explore the header");
    const main = hub.screens.show("m.html", "m");
    const a = hub.screens.show("a.html", "a", undefined, { asker: sub("A") });
    const cli = hub.screens.show("q.html", "q", undefined, { via: "cli" });
    hub.handle(t, { type: "send", text: "go" });
    hub.handle(t, { type: "interrupt" });
    expect(await main).toEqual({ status: "cancelled", file: "m.html" });
    expect(hub.screens.openScreens().map((c) => c.file)).toEqual(["a.html", "q.html"]);
    hub.updateSubagent(info("A", "stopped"));
    expect(await a).toEqual({ status: "cancelled", file: "a.html" });
    const late: ServerMsg[] = [];
    hub.connect({ send: (m) => void late.push(m) });
    const hello = late.find((m) => m.type === "hello") as Extract<ServerMsg, { type: "hello" }>;
    expect(hello.openScreens.map((c) => c.file)).toEqual(["q.html"]);
    hub.stop();
    expect(await cli).toEqual({ status: "cancelled", file: "q.html" });
  });
});

describe("acceptedDefault (Accept recommended)", () => {
  it("is logged with the pick and says so in decisions.md", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { broker, files } = setup();
    void broker.show("q.html", "q");
    const id = broker.openScreens()[0]!.id;
    expect(broker.submit(id, { choices: ["b"], recommended: ["b"], labels: { b: "Toolbar" }, acceptedDefault: true })).toEqual({ ok: true });
    const line = JSON.parse(readFileSync(join(files.dir, "results.jsonl"), "utf8").trim());
    expect(line).toMatchObject({ acceptedDefault: true, followedRecommendation: true });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **Accepted the recommendation** in one click (Accept recommended)");
    void broker.show("r.html", "r");
    expect(broker.submit(broker.openScreens()[0]!.id, { choices: [], acceptedDefault: "yes" })).toEqual({ ok: false, error: "acceptedDefault must be true or false" });
  });
});
