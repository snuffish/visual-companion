import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { UsageError, missingBuild, parseArgs, readBrief } from "../../src/server/cli/args.js";
import { findTranscript, sessionCwd } from "../../src/server/session/cwd.js";
import { RELOAD_DEBOUNCE_MS, debounce, watchBuilds } from "../../src/server/cli/dev.js";
import { IdleWatch, installStopHandlers } from "../../src/server/cli/lifecycle.js";
import { lockFork } from "../../src/server/cli/lock.js";
import { browserCommand } from "../../src/server/cli/open.js";
import { FakeClock, tempDir } from "./helpers.js";

const ID = "3f21c524-468e-4cbf-aa17-2f754f1e0709";

describe("server/cwd.ts", () => {
  function projects(dirs: string[], lines: string[] = [JSON.stringify({ type: "queue-operation" }), JSON.stringify({ cwd: "/tmp/wt-with-dash/x" })]) {
    const root = tempDir();
    for (const d of dirs) {
      mkdirSync(join(root, d));
      writeFileSync(join(root, d, `${ID}.jsonl`), lines.join("\n"));
    }
    return root;
  }
  it("finds by id and reads cwd from the first record that has one (dashed worktree path)", () => {
    const root = projects(["-tmp-wt-with-dash-x"]);
    expect(sessionCwd(ID, root)).toBe("/tmp/wt-with-dash/x");
  });
  it("errors on 0 and on 2 matches, and on a non-id", () => {
    expect(() => findTranscript(ID, projects([]))).toThrow(/No transcript/);
    expect(() => findTranscript(ID, projects(["a", "b"]))).toThrow(/2 transcripts/);
    expect(() => findTranscript("../../etc/passwd", projects(["a"]))).toThrow(/not a session id/);
  });
});

describe("server/args.ts vc", () => {
  it("parses --fork, --brief, --no-open, --port", () => {
    expect(parseArgs(["--fork", ID, "--brief", "hi there", "--no-open", "--port=4242"])).toEqual({
      fork: ID,
      continue: false,
      force: false,
      brief: "hi there",
      open: false,
      port: 4242,
      help: false,
      doctor: false,
      permissionMode: null,
      dev: false,
    });
    expect(parseArgs([])).toMatchObject({ fork: null, brief: null, open: true, port: 0 });
  });
  it("--permission-mode takes the four safe modes and refuses bypassPermissions", () => {
    expect(parseArgs(["--permission-mode", "default"]).permissionMode).toBe("default");
    expect(parseArgs(["--permission-mode=plan"]).permissionMode).toBe("plan");
    expect(() => parseArgs(["--permission-mode", "bypassPermissions"])).toThrow(/must be one of/);
    expect(() => parseArgs(["--permission-mode", "dontAsk"])).toThrow(UsageError);
  });
  it("doctor is a subcommand with no arguments", () => {
    expect(parseArgs(["doctor"]).doctor).toBe(true);
    expect(() => parseArgs(["doctor", "--port", "1"])).toThrow(/no arguments/);
    expect(() => parseArgs(["--no-open", "doctor"])).toThrow(/Unknown argument/);
  });
  it("--continue takes --force; neither goes with --fork, and --force needs --continue", () => {
    expect(parseArgs(["--continue"])).toMatchObject({ continue: true, force: false, fork: null });
    expect(parseArgs(["--continue", "--force"])).toMatchObject({ continue: true, force: true });
    expect(() => parseArgs(["--continue", "--fork", ID])).toThrow(/cannot be used together/);
    expect(() => parseArgs(["--force"])).toThrow(/only goes with --continue/);
  });
  it("--dev is off unless given", () => {
    expect(parseArgs([]).dev).toBe(false);
    expect(parseArgs(["--dev", "--continue"])).toMatchObject({ dev: true, continue: true });
  });
  it("dev watch: a burst of writes reloads once; neither build empties web/dist", () => {
    vi.useFakeTimers();
    try {
      const fire = vi.fn();
      const d = debounce(fire, RELOAD_DEBOUNCE_MS);
      d.call();
      d.call();
      vi.advanceTimersByTime(RELOAD_DEBOUNCE_MS - 1);
      d.call();
      vi.advanceTimersByTime(RELOAD_DEBOUNCE_MS);
      expect(fire).toHaveBeenCalledTimes(1);
      d.call();
      d.cancel();
      vi.advanceTimersByTime(RELOAD_DEBOUNCE_MS);
      expect(fire).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
    for (const args of watchBuilds()) {
      expect(args).toContain("--watch");
      expect(args).toContain("--no-emptyOutDir");
    }
  });
  it("--host is refused, unknown flags and missing values too", () => {
    expect(() => parseArgs(["--host", "0.0.0.0"])).toThrow(UsageError);
    expect(() => parseArgs(["--host=0.0.0.0"])).toThrow(/127.0.0.1 only/);
    expect(() => parseArgs(["--fork"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--fork", "--no-open"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--bogus"])).toThrow(/Unknown/);
  });
  it("--brief reads a file when one exists", () => {
    const f = join(tempDir(), "brief.md");
    writeFileSync(f, "from file");
    expect(readBrief(f)).toBe("from file");
    expect(readBrief("plain text")).toBe("plain text");
    expect(() => readBrief("   ")).toThrow(UsageError);
  });
  it("missing web/dist prints the build command", () => {
    const root = tempDir();
    expect(missingBuild(root)).toContain(`npm --prefix ${root} run build`);
    mkdirSync(join(root, "dist", "web"), { recursive: true });
    mkdirSync(join(root, "dist", "runtime"), { recursive: true });
    writeFileSync(join(root, "dist", "web", "index.html"), "");
    writeFileSync(join(root, "dist", "runtime", "runtime.js"), "");
    expect(missingBuild(root)).toBeNull();
  });
});

describe("server/lifecycle.ts IdleWatch", () => {
  it("stops after 4 h with no tab and no agent activity", () => {
    const clock = new FakeClock();
    const onIdle = vi.fn();
    const w = new IdleWatch(onIdle, 4 * 3600_000, clock);
    clock.advance(3 * 3600_000);
    w.touch();
    clock.advance(3 * 3600_000);
    expect(onIdle).not.toHaveBeenCalled();
    clock.advance(3600_000);
    expect(onIdle).toHaveBeenCalledOnce();
  });
  it("a connected tab or a running turn keeps it alive", () => {
    const clock = new FakeClock();
    const onIdle = vi.fn();
    const w = new IdleWatch(onIdle, 1000, clock);
    w.setClients(1);
    clock.advance(10_000);
    w.setClients(0);
    w.setBusy(true);
    clock.advance(10_000);
    expect(onIdle).not.toHaveBeenCalled();
    w.setBusy(false);
    clock.advance(1000);
    expect(onIdle).toHaveBeenCalledOnce();
  });
});

describe("server/lifecycle.ts installStopHandlers", () => {
  it("SIGTERM, SIGINT and a crash call stop (which kills the child) once", () => {
    const handlers: Record<string, (...a: unknown[]) => void> = {};
    const proc = {
      once: (ev: string, fn: (...a: unknown[]) => void) => ((handlers[ev] = fn), proc),
      on: (ev: string, fn: (...a: unknown[]) => void) => ((handlers[ev] = fn), proc),
      exitCode: undefined as unknown,
    };
    const stop = vi.fn();
    installStopHandlers(proc as never, stop);
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    handlers.unhandledRejection!(new Error("nope"));
    expect(write).toHaveBeenCalledWith("vc: unhandled rejection: nope\n");
    write.mockRestore();
    expect(stop).not.toHaveBeenCalled();
    handlers.SIGTERM!();
    handlers.SIGINT!();
    handlers.uncaughtException!(new Error("boom"));
    expect(stop).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledWith("SIGTERM");
  });
});

describe("server/lock.ts", () => {
  it("refuses a second fork of the same id while the owner lives; takes over a stale lock", () => {
    const root = tempDir();
    const release = lockFork(root, ID);
    expect(() => lockFork(root, ID)).toThrow(/already open/);
    release();
    const again = lockFork(root, ID);
    again();
    lockFork(root, ID, 2 ** 22 + 12345)();
    writeFileSync(join(root, ".visual-companion", "locks", `${ID}.pid`), String(2 ** 22 + 12345));
    expect(() => lockFork(root, ID)()).not.toThrow();
  });
});

describe("server/open.ts browserCommand", () => {
  it("passes the URL as one argv element", () => {
    const url = "http://127.0.0.1:1/?key=a;rm -rf ~";
    expect(browserCommand(url, "linux", "6.1", { DISPLAY: ":0" })).toEqual({ bin: "xdg-open", args: [url] });
    expect(browserCommand(url, "darwin", "", {})).toEqual({ bin: "open", args: [url] });
    expect(browserCommand(url, "linux", "6.1", {})).toBeNull();
    expect(browserCommand(url, "linux", "6.1", { VC_BROWSER: "brave" })).toEqual({ bin: "brave", args: [url] });
  });
});
