import { describe, expect, it, vi } from "vitest";
import { Hub } from "../../../src/server/session/hub.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { nextSession, SessionRunner, type LaunchSpec, type RunnerAgent, type SwitchFacts } from "../../../src/server/session/session-runner.js";
import { FakeClock, tempDir } from "../helpers.js";

const A = "aaaaaaaa-1111-2222-3333-444444444444";
const B = "bbbbbbbb-1111-2222-3333-444444444444";
const facts = (f: Partial<SwitchFacts> = {}): SwitchFacts => ({ here: "/here", current: A, lockedId: null, runningTrusted: false, trustOf: () => undefined, ...f });

describe("nextSession", () => {
  it("resume: in place, keeps the running trust, and keeps a lock this run already holds", () => {
    const n = nextSession({ kind: "resume", sessionId: A, before: [] }, facts({ runningTrusted: true, lockedId: A }));
    expect(n).toMatchObject({ cwd: "/here", forkOf: null, resume: { id: A, fork: false }, trusted: true, lock: "keep" });
    expect(nextSession({ kind: "resume", sessionId: A, before: [] }, facts()).lock).toEqual({ on: A });
  });

  it("rewind: a fork cut at the message, or a fresh session before the first one, on the same lock", () => {
    const t = { kind: "rewind" as const, sessionId: A, messageId: "m", fromEnd: 1, text: "x".repeat(70), before: [] };
    expect(nextSession(t, facts({ rewindAt: "u1" }))).toMatchObject({ forkOf: A, resumeAt: "u1", trusted: true, lock: "keep" });
    expect(nextSession(t, facts({ rewindAt: null, trustOf: () => false }))).toMatchObject({ forkOf: null, trusted: false });
    expect(nextSession(t, facts({ rewindAt: "u1" })).notice).toContain(`${"x".repeat(60)}…`);
  });

  it("fork: that session's folder, trusted, locked, and the new origin", () => {
    const n = nextSession({ kind: "fork", sessionId: B }, facts({ fork: { cwd: "/there", exists: true, history: [] } }));
    expect(n).toMatchObject({ cwd: "/there", forkOf: B, trusted: true, lock: { on: B }, origin: B });
  });

  it("fork: refuses the running session and a folder that is gone", () => {
    expect(() => nextSession({ kind: "fork", sessionId: A }, facts())).toThrow("That is the session you are in.");
    expect(() => nextSession({ kind: "fork", sessionId: B }, facts({ fork: { cwd: "/gone", exists: false, history: [] } }))).toThrow("/gone");
  });

  it("new: this folder, no lock, and asks for trust unless the folder was answered", () => {
    expect(nextSession({ kind: "new" }, facts())).toMatchObject({ cwd: "/here", forkOf: null, trusted: null, lock: { on: null } });
    expect(nextSession({ kind: "new" }, facts({ trustOf: () => true })).trusted).toBe(true);
  });
});

describe("SessionRunner", () => {
  function setup() {
    const here = tempDir();
    const files = new SessionFiles(tempDir(), "app");
    const hub = new Hub({ files, context: { cwd: here, forkOf: null, sessionId: null }, screenUrl: (id) => id, clock: new FakeClock() });
    const started: { spec: LaunchSpec; live: () => boolean; agent: RunnerAgent }[] = [];
    const released: string[] = [];
    const lock = vi.fn((_cwd: string, id: string) => () => void released.push(id));
    const runner = new SessionRunner({
      hub,
      files,
      newAgent: async (spec, _trust, live) => {
        const agent: RunnerAgent = { sessionId: null, send: () => {}, interrupt: vi.fn(async () => {}), close: vi.fn(), start: async () => {} };
        started.push({ spec, live, agent });
        return agent;
      },
      lock,
      artifactRoot: (c) => c,
      sessionCwd: () => here,
      historyMessages: async () => [],
      rewindAt: async () => null,
      moved: () => {},
      stopping: () => false,
    });
    return { hub, runner, started, lock, released, here };
  }

  it("a fork stops the old agent, makes its events stale, takes the lock and starts the copy", async () => {
    const { hub, runner, started, lock, here } = setup();
    await runner.start({ cwd: here, forkOf: null, resumeId: null, trusted: true, brief: null });
    expect(started[0]!.live()).toBe(true);
    await runner.switchTo({ kind: "fork", sessionId: B });
    await vi.waitFor(() => expect(started).toHaveLength(2));
    expect(started[0]!.agent.interrupt).toHaveBeenCalled();
    expect(started[0]!.agent.close).toHaveBeenCalled();
    expect(started[0]!.live()).toBe(false);
    expect(started[1]!.live()).toBe(true);
    expect(started[1]!.spec).toMatchObject({ forkOf: B, trusted: true });
    expect(lock).toHaveBeenCalledWith(started[1]!.spec.cwd, B);
    expect(hub.context).toMatchObject({ forkOf: B, origin: B });
  });

  it("a new session after a fork lets go of the fork's lock", async () => {
    const { runner, started, released, here } = setup();
    await runner.start({ cwd: here, forkOf: null, resumeId: null, trusted: true, brief: null });
    await runner.switchTo({ kind: "fork", sessionId: B });
    await vi.waitFor(() => expect(started).toHaveLength(2));
    await runner.switchTo({ kind: "new" });
    await vi.waitFor(() => expect(started).toHaveLength(3));
    expect(released).toEqual([B]);
  });

  it("refuses a second switch while one runs", async () => {
    const { runner } = setup();
    const first = runner.switchTo({ kind: "fork", sessionId: B });
    await expect(runner.switchTo({ kind: "new" })).rejects.toThrow("Already switching sessions.");
    await first;
  });
});
