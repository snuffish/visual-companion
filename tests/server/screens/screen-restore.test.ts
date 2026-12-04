import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Hub, type AgentLike, type Client } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { findScreens, screenCounts } from "../../../src/server/screens/screen-log.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { FakeClock, tempDir } from "../helpers.js";

const X = "11111111-2222-3333-4444-555555555555";
const Y = "66666666-7777-8888-9999-000000000000";

/** One vc run in `root`: a hub with its own app-session folder. */
function run(root: string, name: string) {
  const files = new SessionFiles(root, name);
  const hub = new Hub({ files, context: { cwd: "/w", forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, clock: new FakeClock(), graceMs: 1 });
  return { hub, files };
}

function tab(): Client & { got: ServerMsg[] } {
  const got: ServerMsg[] = [];
  return { got, send: (m) => got.push(m) };
}

function fakeAgent(): AgentLike & { sent: string[] } {
  const sent: string[] = [];
  return { sent, send: (t) => void sent.push(t), interrupt: async () => {}, close: () => {}, sessionId: Y };
}

/** Run 1 shows two screens under session X, the first answered, the second left waiting. */
async function firstRun(root: string, end: (hub: Hub) => void) {
  const { hub } = run(root, "run1");
  hub.setContext({ sessionId: X });
  const a = hub.screens.show("one.html", "<p>1</p>");
  hub.handle(tab(), { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["a"] } });
  await a;
  void hub.screens.show("two.html", "<p>2</p>");
  end(hub);
}

describe("restoring screens after vc stops", () => {
  it("a crash leaves the last screen waiting; a fork brings both back and the answer reaches Claude", async () => {
    const root = tempDir();
    await firstRun(root, () => {}); // crash: nothing closes the second screen

    const found = findScreens([root], X);
    expect(found.screens.map((s) => s.file)).toEqual(["one.html", "two.html"]);
    expect(found.pending).toBe(true);

    const { hub, files } = run(root, "run2");
    const t = tab();
    hub.connect(t);
    hub.restoreScreens(found);
    const hello = t.got.filter((m) => m.type === "hello").pop() as Extract<ServerMsg, { type: "hello" }>;
    expect(hello.screens!.map((s) => s.file)).toEqual(["one.html", "two.html"]);
    const open = hello.openScreens[0]!;
    expect(hello.openScreens.map((c) => c.file)).toEqual(["two.html"]);
    expect(hub.screens.html(open.id)).toBe("<p>2</p>");

    // No agent yet: the answer is refused and the screen keeps waiting.
    hub.handle(t, { type: "screen-submit", id: open.id, result: { choices: ["b"] } });
    expect(t.got.pop()).toMatchObject({ type: "error" });
    expect(hub.screens.current()?.id).toBe(open.id);

    const agent = fakeAgent();
    hub.attachAgent(agent);
    hub.handle(t, { type: "screen-submit", id: open.id, result: { choices: ["b"] } });
    expect(hub.screens.current()).toBeNull();
    expect(agent.sent).toHaveLength(1);
    expect(agent.sent[0]).toContain("two.html");
    expect(agent.sent[0]).toContain('"b"');
    expect(JSON.parse(readFileSync(files.resultPath, "utf8"))).toMatchObject({ screen: "two.html", choices: ["b"] });

    // The new session (Y) now owns those screens too, answered: a fork of Y brings them back, nothing waiting.
    hub.setContext({ sessionId: Y });
    const again = findScreens([root], Y);
    expect(again.screens.map((s) => s.file)).toEqual(["one.html", "two.html"]);
    expect(again.pending).toBe(false);
  });

  it("a normal stop (Ctrl-C) or a session switch brings the waiting screen back too", async () => {
    for (const end of [(h: Hub) => h.stop(), (h: Hub) => h.reset({ cwd: "/w", forkOf: null, sessionId: null })]) {
      const root = tempDir();
      await firstRun(root, end);
      expect(findScreens([root], X).pending).toBe(true);
    }
  });

  it("a screen the user left on purpose (Stop, Back to CLI) or already sent is not reopened", async () => {
    const ends: ((h: Hub) => void)[] = [
      (h) => {
        h.attachAgent(fakeAgent());
        h.setBusy(true);
        h.handle(tab(), { type: "interrupt" });
      },
      (h) => void h.backToCli(),
      (h) => h.handle(tab(), { type: "screen-submit", id: h.screens.current()!.id, result: {} }),
    ];
    for (const end of ends) {
      const root = tempDir();
      await firstRun(root, end);
      const found = findScreens([root], X);
      expect(found.screens).toHaveLength(2);
      expect(found.pending).toBe(false);
    }
  });

  it("the agent showing a new screen supersedes a restored one without messaging Claude", async () => {
    const root = tempDir();
    await firstRun(root, () => {});
    const { hub } = run(root, "run2");
    const agent = fakeAgent();
    hub.attachAgent(agent);
    hub.restoreScreens(findScreens([root], X));
    void hub.screens.show("three.html", "<p>3</p>");
    expect(hub.screens.current()?.file).toBe("three.html");
    expect(agent.sent).toEqual([]);
  });

  it("a vc show screen is never brought back: not when it crashed waiting, nor among other screens", async () => {
    const root = tempDir();
    const { hub, files } = run(root, "run1");
    hub.setContext({ sessionId: X });
    const a = hub.screens.show("one.html", "<p>1</p>");
    hub.handle(tab(), { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["a"] } });
    await a;
    void hub.screens.show("cli.html", "<p>cli</p>", undefined, { via: "cli" }); // crash while it waits
    const log = readFileSync(join(files.dir, "screens.jsonl"), "utf8");
    expect(log).toContain('"file":"cli.html","path"');
    expect(log).toMatch(/"file":"cli.html".*"via":"cli"/);
    expect(findScreens([root], X)).toEqual({ screens: [{ file: "one.html", path: join(files.content, "one.html") }], pending: false });
    // The History panel still counts it: it was shown in that session.
    expect(screenCounts([root])).toEqual(new Map([[X, 2]]));
  });

  it("a vc show screen shown before the session id was known is logged with via once it is", () => {
    const root = tempDir();
    const { hub, files } = run(root, "run1");
    void hub.screens.show("cli.html", "<p>cli</p>", undefined, { via: "cli" });
    hub.setContext({ sessionId: X });
    expect(readFileSync(join(files.dir, "screens.jsonl"), "utf8")).toMatch(/"file":"cli.html".*"via":"cli"/);
    expect(findScreens([root], X).screens).toEqual([]);
  });

  it("ignores other sessions, missing files, torn lines and paths outside vc's folders", () => {
    const root = tempDir();
    const files = new SessionFiles(root, "run1");
    const own = files.writeScreen("ok.html", "<p>ok</p>");
    const log = join(files.dir, "screens.jsonl");
    const outside = join(tempDir(), "secret.html");
    writeFileSync(outside, "x");
    const shown = (id: string, path: string, session = X) => JSON.stringify({ t: "shown", id, file: "f.html", path, session, at: 1 }) + "\n";
    appendFileSync(log, shown("1", own) + shown("2", own.replace("ok", "gone")) + shown("3", outside) + shown("4", own, Y) + '{"t":"sho');
    expect(findScreens([root], X)).toEqual({ screens: [{ file: "f.html", path: own, waiting: true, at: 1 }], pending: true });
    expect(findScreens([tempDir()], X)).toEqual({ screens: [], pending: false });
    // The History panel's count goes by the same rules: one own, existing file per session, shown once.
    expect(screenCounts([root, root])).toEqual(new Map([[X, 1], [Y, 1]]));
    expect(screenCounts([tempDir()])).toEqual(new Map());
  });
});

describe("restoring with the inbox", () => {
  it("main's screen comes back even when a subagent showed one after it; the subagent's does not", async () => {
    const root = tempDir();
    const { hub } = run(root, "run1");
    hub.setContext({ sessionId: X });
    void hub.screens.show("main.html", "<p>m</p>");
    void hub.screens.show("sub.html", "<p>s</p>", undefined, { asker: { kind: "subagent", id: "t1", label: "Explore" } });
    // crash: neither closes
    const found = findScreens([root], X);
    expect(found.screens.map((s) => [s.file, s.waiting ?? false])).toEqual([
      ["main.html", true],
      ["sub.html", false],
    ]);
    const next = run(root, "run2");
    next.hub.setContext({ sessionId: Y });
    next.hub.restoreScreens(found);
    expect(next.hub.screens.openScreens().map((c) => [c.file, c.asker?.kind])).toEqual([["main.html", "main"]]);
    // A later restart of Y: main.html still waits; sub.html was logged as done.
    expect(findScreens([root], Y).screens.map((s) => [s.file, s.waiting ?? false])).toEqual([
      ["main.html", true],
      ["sub.html", false],
    ]);
  });
});
