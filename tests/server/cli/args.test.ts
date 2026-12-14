import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { UsageError, missingBuild, originAppUrlOf, parseArgs, readBrief, returnTargetOf } from "../../../src/server/cli/args.js";
import { tempDir } from "../helpers.js";

const ID = "3f21c524-468e-4cbf-aa17-2f754f1e0709";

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
      returnTo: null,
      backTo: null,
      dev: false,
      show: null,
      decisions: null,
      why: null,
      check: null,
      mcp: null,
    });
    expect(parseArgs([])).toMatchObject({ fork: null, brief: null, open: true, port: 0 });
  });
  it("--return-to takes cli or desktop; without it a desktop-app start returns to the app", () => {
    expect(parseArgs([]).returnTo).toBeNull();
    expect(parseArgs(["--return-to", "desktop"]).returnTo).toBe("desktop");
    expect(parseArgs(["--return-to=cli"]).returnTo).toBe("cli");
    expect(() => parseArgs(["--return-to", "app"])).toThrow(/cli or desktop/);
    expect(returnTargetOf(null, { CLAUDE_CODE_ENTRYPOINT: "claude-desktop" })).toBe("desktop");
    expect(returnTargetOf(null, { CLAUDE_CODE_ENTRYPOINT: "cli" })).toBe("cli");
    expect(returnTargetOf(null, {})).toBe("cli");
    expect(returnTargetOf("cli", { CLAUDE_CODE_ENTRYPOINT: "claude-desktop" })).toBe("cli");
  });

  it("--back-to takes original or copy; absent it is null (the original)", () => {
    expect(parseArgs(["--fork", "abc"]).backTo).toBeNull();
    expect(parseArgs(["--fork", "abc", "--back-to", "copy"]).backTo).toBe("copy");
    expect(parseArgs(["--back-to=original"]).backTo).toBe("original");
    expect(() => parseArgs(["--back-to", "fork"])).toThrow(UsageError);
  });

  it("opens the original desktop session in place only when vc forks the session it was started from", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    const env = { CLAUDE_CODE_SESSION_ID: id, CLAUDE_CODE_HOST_SESSION_ID: `local_${id}` };
    expect(originAppUrlOf(id, env)).toBe(`claude://code/continue?session=local_${id}`);
    expect(originAppUrlOf("99999999-8888-7777-6666-555555555555", env)).toBeNull();
    expect(originAppUrlOf(id, { CLAUDE_CODE_SESSION_ID: id })).toBeNull();
    expect(originAppUrlOf(id, { ...env, CLAUDE_CODE_HOST_SESSION_ID: "cse_x/../y" })).toBeNull();
    expect(originAppUrlOf(null, env)).toBeNull();
  });

  it("--permission-mode takes the four safe modes and refuses bypassPermissions", () => {
    expect(parseArgs(["--permission-mode", "default"]).permissionMode).toBe("default");
    expect(parseArgs(["--permission-mode=plan"]).permissionMode).toBe("plan");
    expect(() => parseArgs(["--permission-mode", "bypassPermissions"])).toThrow(/must be one of/);
    expect(() => parseArgs(["--permission-mode", "dontAsk"])).toThrow(UsageError);
  });
  it("mcp is a subcommand with an optional --dir", () => {
    expect(parseArgs(["mcp"]).mcp).toEqual({ dir: null, inbox: true });
    const dir = tempDir();
    expect(parseArgs(["mcp", "--dir", dir]).mcp).toEqual({ dir, inbox: true });
    expect(parseArgs(["mcp", "--no-inbox", "--dir", dir]).mcp).toEqual({ dir, inbox: false });
    expect(() => parseArgs(["mcp", "--dir", dir, "--dir", dir])).toThrow(UsageError);
    expect(() => parseArgs(["mcp", "--dir", join(dir, "missing")])).toThrow(/is not a folder/);
    expect(() => parseArgs(["mcp", "--port", "1"])).toThrow(/only --dir <path> and --no-inbox/);
    expect(() => parseArgs(["mcp", "--dir"])).toThrow(UsageError);
  });
  it("doctor is a subcommand with no arguments", () => {
    expect(parseArgs(["doctor"]).doctor).toBe(true);
    expect(() => parseArgs(["doctor", "--port", "1"])).toThrow(/no arguments/);
    expect(() => parseArgs(["--no-open", "doctor"])).toThrow(/Unknown argument/);
  });
  it("show takes one .html file, --port and --timeout", () => {
    expect(parseArgs(["show", "a.html"]).show).toEqual({ file: "a.html", port: null, timeoutSec: null });
    expect(parseArgs(["show", "--port", "4242", "dir/a.html", "--timeout=90"]).show).toEqual({ file: "dir/a.html", port: 4242, timeoutSec: 90 });
    expect(() => parseArgs(["show"])).toThrow(/needs a screen file/);
    expect(() => parseArgs(["show", "a.html", "b.html"])).toThrow(/one screen file/);
    expect(() => parseArgs(["show", "a.png"])).toThrow(/end in .html/);
    expect(() => parseArgs(["show", "a.html", "--port", "0"])).toThrow(/1-65535/);
    expect(() => parseArgs(["show", "a.html", "--timeout", "-1"])).toThrow(/above 0/);
    expect(() => parseArgs(["show", "a.html", "--timeout"])).toThrow(/needs a value/);
    expect(() => parseArgs(["show", "a.html", "--no-open"])).toThrow(/Unknown argument for vc show/);
  });
  it("decisions takes only --all", () => {
    expect(parseArgs(["decisions"]).decisions).toEqual({ all: false });
    expect(parseArgs(["decisions", "--all"]).decisions).toEqual({ all: true });
    expect(() => parseArgs(["decisions", "--port", "1"])).toThrow(/only --all or --records/);
    expect(parseArgs(["decisions", "--records"]).decisions).toEqual({ all: false, records: true });
    expect(() => parseArgs(["decisions", "--all", "--records"])).toThrow(/only --all or --records/);
    expect(parseArgs(["decisions", "revoke", "3", "--reason", "went  back"]).decisions).toEqual({ all: false, revoke: { id: "0003", reason: "went back" } });
    expect(parseArgs(["decisions", "revoke", "--reason=x", "0012"]).decisions?.revoke).toEqual({ id: "0012", reason: "x" });
    expect(() => parseArgs(["decisions", "revoke", "3"])).toThrow(/--reason/);
    expect(() => parseArgs(["decisions", "revoke", "abc", "--reason", "x"])).toThrow(/record number/);
    expect(() => parseArgs(["decisions", "revoke", "1", "2", "--reason", "x"])).toThrow(/one record/);
    expect(parseArgs(["why", "src/a.ts:3"]).why).toEqual({ target: "src/a.ts:3", json: false });
    expect(parseArgs(["why", "--json", "0003"]).why).toEqual({ target: "0003", json: true });
    expect(() => parseArgs(["why"])).toThrow(/one file/);
    expect(() => parseArgs(["why", "a", "--x"])).toThrow(/Unknown argument/);
    expect(parseArgs([]).show).toBeNull();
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
    writeFileSync(join(root, "dist", "runtime", "live.js"), "");
    expect(missingBuild(root)).toBeNull();
  });
});
