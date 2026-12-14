import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it, vi } from "vitest";
import { Agent, buildOptions, type AgentConfig } from "../../../src/server/agent/agent.js";
import { bashContext, bashWriteTargets, capOutput, runShell } from "../../../src/server/agent/bash.js";
import { rewindPoint, toUIMessages } from "../../../src/server/session/history.js";
import { Hub, type AgentLike, type Client, type SwitchTarget } from "../../../src/server/session/hub.js";
import { BASH_FLAG, type BashResult, type ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { FakeClock, tempDir } from "../helpers.js";

const SID = "11111111-2222-3333-4444-555555555555";
const msg = (type: "user" | "assistant", uuid: string, content: unknown, parent: string | null = null) =>
  ({ type, uuid, session_id: SID, message: { content }, parent_tool_use_id: parent }) as SessionMessage;

const stored = [
  msg("user", "u1", "first"),
  msg("assistant", "a1", [{ type: "tool_use", id: "t1", name: "Task", input: {} }]),
  msg("assistant", "s1", [{ type: "text", text: "subagent" }], "t1"),
  msg("user", "r1", [{ type: "tool_result", tool_use_id: "t1", content: "ok" }]),
  msg("user", "u2", "second"),
  msg("assistant", "a2", [{ type: "text", text: "done" }]),
];

describe("rewindPoint", () => {
  it("cuts at the last main-thread entry before the message, found by id", () => {
    expect(rewindPoint(stored, { messageId: "u2", fromEnd: 9, text: "" })).toBe("r1");
  });
  it("falls back to the place from the end when the words match", () => {
    expect(rewindPoint(stored, { messageId: "other", fromEnd: 0, text: "second" })).toBe("r1");
    expect(() => rewindPoint(stored, { messageId: "other", fromEnd: 0, text: "something else" })).toThrow("not in the saved session");
  });
  it("returns null for the first message: nothing to keep", () => {
    expect(rewindPoint(stored, { messageId: "u1", fromEnd: 1, text: "first" })).toBeNull();
  });
});

describe("! <cmd>", () => {
  it("history shows a stored shell run as the command", () => {
    const r: BashResult = { command: "echo </bash-input> hi", output: "x", exitCode: 0, timedOut: false };
    const out = toUIMessages([msg("user", "b1", bashContext(r))]);
    expect(out[0]!.parts).toEqual([{ type: "text", content: "! echo </bash-input> hi" }]);
  });

  it("capOutput keeps the end", () => {
    expect(capOutput("abcdef", 3)).toBe("…def");
  });

  it("runShell runs in the folder and reports the exit code", async () => {
    const dir = tempDir();
    const r = await runShell("pwd; echo oops >&2; exit 3", dir, new AbortController().signal);
    expect(r.output).toContain("oops");
    expect(r.output.split("\n")[0]).toMatch(/vc-test-/);
    expect(r.exitCode).toBe(3);
  });

  /** True while a process with that pid runs. */
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const gone = async (pid: number) => {
    for (let i = 0; i < 50 && alive(pid); i++) await new Promise((r) => setTimeout(r, 20));
    return !alive(pid);
  };
  const childPid = (output: string) => Number(/^(\d+)$/m.exec(output)![1]);

  it("runShell: a background child holding the pipes does not hold back the result", async () => {
    const started = Date.now();
    const r = await runShell("sleep 5 & echo $!; echo done", tempDir(), new AbortController().signal);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r).toMatchObject({ exitCode: 0, timedOut: false });
    expect(r.output).toContain("done");
    process.kill(childPid(r.output), "SIGKILL");
  });

  it("runShell: Stop ends the shell and its background child, and the result comes", async () => {
    const ctl = new AbortController();
    const p = runShell("sleep 30 & echo $!; wait", tempDir(), ctl.signal);
    await new Promise((r) => setTimeout(r, 200));
    const started = Date.now();
    ctl.abort();
    const r = await p;
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.timedOut).toBe(false);
    expect(await gone(childPid(r.output))).toBe(true);
  });

  it("runShell: an already-aborted signal stops the command at once", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const started = Date.now();
    await runShell("sleep 30", tempDir(), ctl.signal);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("runShell: the timeout ends the shell and its background child", async () => {
    const r = await runShell("sleep 30 & echo $!; wait", tempDir(), new AbortController().signal, { timeoutMs: 300 });
    expect(r.timedOut).toBe(true);
    expect(await gone(childPid(r.output))).toBe(true);
  });

  it("runShell: a group that ignores SIGTERM gets SIGKILL after the grace period", async () => {
    const started = Date.now();
    const r = await runShell("trap '' TERM; sleep 30 & echo $!; wait", tempDir(), new AbortController().signal, { timeoutMs: 200, graceMs: 300 });
    expect(r.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(await gone(childPid(r.output))).toBe(true);
  });

  it("the hub clears busy when Stop ends a real `! cmd &`", async () => {
    const hub = new Hub({ files: new SessionFiles(tempDir(), "s"), context: { cwd: tempDir(), forkOf: null, sessionId: null }, screenUrl: (id) => id, clock: new FakeClock() });
    hub.attachAgent({ sessionId: null, send: vi.fn(), append: vi.fn(), interrupt: async () => {}, close: () => {} });
    const got: ServerMsg[] = [];
    const client: Client = { send: (m) => got.push(m) };
    hub.connect(client);
    hub.handle(client, { type: "bash", command: "sleep 30 & sleep 30" });
    expect(got).toContainEqual({ type: "busy", busy: true });
    await new Promise((r) => setTimeout(r, 200));
    hub.handle(client, { type: "interrupt" });
    for (let i = 0; i < 100 && !got.some((m) => m.type === "busy" && !m.busy); i++) await new Promise((r) => setTimeout(r, 20));
    expect(got).toContainEqual({ type: "busy", busy: false });
  });

  it("the hub shows the command at once, then the output, and appends it for Claude without a turn", async () => {
    let finish: (r: BashResult) => void = () => {};
    const shell = vi.fn(() => new Promise<BashResult>((r) => (finish = r)));
    const hub = new Hub({ files: new SessionFiles(tempDir(), "s"), context: { cwd: "/w", forkOf: null, sessionId: null }, screenUrl: (id) => id, clock: new FakeClock(), shell });
    const append = vi.fn();
    const send = vi.fn();
    hub.attachAgent({ sessionId: null, send, append, interrupt: async () => {}, close: () => {} });
    const got: ServerMsg[] = [];
    const client: Client = { send: (m) => got.push(m) };
    hub.connect(client);

    hub.handle(client, { type: "bash", command: "  ls -la " });
    expect(shell).toHaveBeenCalledWith("ls -la", "/w", expect.any(AbortSignal));
    const snaps = () => got.filter((m) => m.type === "agui").map((m) => (m as { chunk: { messages: { role: string; parts: { content: string }[]; metadata?: object }[] } }).chunk.messages);
    expect(snaps().at(-1)!.at(-1)!.parts[0]!.content).toBe("! ls -la");
    expect(got).toContainEqual({ type: "busy", busy: true });

    // A second one while the first runs is refused.
    hub.handle(client, { type: "bash", command: "pwd" });
    expect(got.at(-1)).toMatchObject({ type: "error" });

    finish({ command: "ls -la", output: "file.txt", exitCode: 0, timedOut: false });
    await new Promise((r) => setTimeout(r, 0));
    const last = snaps().at(-1)!.at(-1)!;
    expect(last.role).toBe("system");
    expect(last.metadata).toMatchObject({ [BASH_FLAG]: { output: "file.txt" } });
    expect(append).toHaveBeenCalledWith(expect.stringContaining("<bash-input>ls -la</bash-input>"), expect.any(String));
    expect(send).not.toHaveBeenCalled();
    expect(got.at(-1)).toEqual({ type: "busy", busy: false });
  });

  it("Stop aborts a running command", () => {
    let signal: AbortSignal | undefined;
    const shell = vi.fn((_c: string, _d: string, s: AbortSignal) => {
      signal = s;
      return new Promise<BashResult>(() => {});
    });
    const hub = new Hub({ files: new SessionFiles(tempDir(), "s"), context: { cwd: "/w", forkOf: null, sessionId: null }, screenUrl: (id) => id, clock: new FakeClock(), shell });
    hub.attachAgent({ sessionId: null, send: vi.fn(), interrupt: async () => {}, close: () => {} });
    const client: Client = { send: () => {} };
    hub.handle(client, { type: "bash", command: "sleep 100" });
    hub.handle(client, { type: "interrupt" });
    expect(signal!.aborted).toBe(true);
  });
});

describe("bashWriteTargets", () => {
  const w = (command: string) => bashWriteTargets(command, "/home/u");

  it("reads output redirections, and skips descriptor dups, input and quoted >", () => {
    expect(w("echo hi > a.ts")).toEqual(["a.ts"]);
    expect(w("echo hi >>src/b.ts 2>/dev/null")).toEqual(["src/b.ts", "/dev/null"]);
    expect(w("npm test 2>&1 | tail; echo x >&2")).toEqual([]);
    expect(w("cmd &> out.log")).toEqual(["out.log"]);
    expect(w("grep x < in.txt; echo 'a > b' \"c > d\"")).toEqual([]);
    expect(w("[[ a > b ]] && (( n > 5 )) && echo ok")).toEqual([]);
  });

  it("writes through here-documents, and ignores the body", () => {
    expect(w("cat > src/a.ts <<'EOF'\nconst x = 1 > 0;\necho no > nope.ts\nEOF\necho y > b.ts")).toEqual(["src/a.ts", "b.ts"]);
    expect(w("cat <<-EOF > c.ts\n\tbody > x\n\tEOF")).toEqual(["c.ts"]);
  });

  it("knows the common file writers", () => {
    expect(w("echo x | tee -a a.ts b.ts")).toEqual(["a.ts", "b.ts"]);
    expect(w("cp -r src/a.ts lib/")).toEqual(["lib/"]);
    expect(w("mv -t dest a b")).toEqual(["dest"]);
    expect(w("rm -rf build; touch -d now t.ts; mkdir -p -m 755 d")).toEqual(["build", "t.ts", "d"]);
    expect(w("sed -i 's/a/b/' a.ts b.ts")).toEqual(["a.ts", "b.ts"]);
    expect(w("sed -i.bak -e 's/a/b/' -e 's/c/d/' a.ts")).toEqual(["a.ts"]);
    expect(w("sed 's/a/b/' a.ts")).toEqual([]);
    expect(w("perl -pi -e 's/a/b/' a.ts")).toEqual(["a.ts"]);
    expect(w("dd if=/dev/zero of=img.bin")).toEqual(["img.bin"]);
    expect(w("curl -sL -o vendor/x.js https://e.x/x.js")).toEqual(["vendor/x.js"]);
    expect(w("git apply fix.patch")).toEqual(["."]);
    expect(w("git apply --check fix.patch; git status")).toEqual([]);
    expect(w("git -C /p am < m.mbox")).toEqual(["/p"]);
    expect(w("patch -p1 < fix.patch")).toEqual(["."]);
    expect(w("FOO=1 sudo -E tee x.ts")).toEqual(["x.ts"]);
  });

  it("follows cd, ~ and nested shells; leaves out what it cannot know", () => {
    expect(w("cd src && echo x > a.ts")).toEqual(["src/a.ts"]);
    expect(w("cd /tmp; echo x > a.ts")).toEqual(["/tmp/a.ts"]);
    expect(w("echo x > ~/n.txt")).toEqual(["/home/u/n.txt"]);
    expect(w("bash -c 'echo x > a.ts'")).toEqual(["a.ts"]);
    expect(w("eval \"rm b.ts\"")).toEqual(["b.ts"]);
    expect(w("echo x > $OUT; echo y > \"$(pwd)/a\"")).toEqual([]);
    expect(w("cd $DIR && echo x > a.ts && echo y > /abs.ts")).toEqual(["/abs.ts"]);
    expect(w("npm run build; python -c 'open(\"a\",\"w\")'; ls -la # > not.ts")).toEqual([]);
  });
});

describe("rewind", () => {
  function setup() {
    const onSwitch = vi.fn(async (_t: SwitchTarget) => {});
    const hub = new Hub({ files: new SessionFiles(tempDir(), "s"), context: { cwd: "/w", forkOf: null, sessionId: SID }, screenUrl: (id) => id, clock: new FakeClock() });
    hub.configure({ onSwitch });
    const agent: AgentLike = { sessionId: SID, send: vi.fn(), interrupt: async () => {}, close: () => {} };
    hub.attachAgent(agent);
    const got: ServerMsg[] = [];
    const client: Client = { send: (m) => got.push(m) };
    return { hub, onSwitch, got, client, agent };
  }

  it("hands main the cut: the message, how many came after it, and the chat before it", async () => {
    const { hub, onSwitch, client, agent } = setup();
    hub.submit("one");
    hub.setBusy(false);
    hub.submit("two");
    hub.setBusy(false);
    const ids = (agent.send as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[3] as string);
    hub.handle(client, { type: "rewind", messageId: ids[0] });
    await new Promise((r) => setTimeout(r, 0));
    const target = onSwitch.mock.calls[0]![0] as Extract<SwitchTarget, { kind: "rewind" }>;
    expect(target).toMatchObject({ kind: "rewind", sessionId: SID, messageId: ids[0], fromEnd: 1, text: "one" });
    expect(target.before.filter((m) => m.role === "user")).toHaveLength(0);
  });

  it("is refused during a turn and for an unknown message", async () => {
    const { hub, onSwitch, got, client } = setup();
    hub.handle(client, { type: "rewind", messageId: "nope" });
    hub.submit("one");
    hub.handle(client, { type: "rewind", messageId: "nope" });
    await new Promise((r) => setTimeout(r, 0));
    expect(onSwitch).not.toHaveBeenCalled();
    expect(got.filter((m) => m.type === "error").map((m) => (m as { message: string }).message)).toEqual([
      "That message is no longer in the chat.",
      "Stop the turn before rewinding.",
    ]);
  });

  it("the agent resumes the fork at the cut and stamps its own message ids", () => {
    const cfg = { claudePath: "c", env: {}, cwd: "/w", forkOf: SID, resumeAt: "r1", trusted: true, appendPrompt: "", mcp: {} as never, canUseTool: (async () => ({})) as never, threadId: "t" } as AgentConfig;
    expect(buildOptions(cfg)).toMatchObject({ resume: SID, forkSession: true, resumeSessionAt: "r1" });
    expect(buildOptions({ ...cfg, resumeAt: null })).not.toHaveProperty("resumeSessionAt");

    const agent = new Agent(cfg, {} as never, (() => ({})) as never);
    const queue = (agent as unknown as { queue: unknown[] }).queue;
    agent.append("ctx", "id-1");
    expect(queue[0]).toMatchObject({ shouldQuery: false, uuid: "id-1", message: { content: "ctx" } });
  });
});
