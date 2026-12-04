import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatChecks, runChecks, type DoctorDeps } from "../../../src/server/cli/doctor.js";
import { tempDir } from "../helpers.js";

/** A machine where everything is in place: a build, a 0600 token, Claude Code and Chrome that answer. */
function healthy(over: Partial<DoctorDeps> = {}): DoctorDeps {
  const root = tempDir();
  mkdirSync(join(root, "dist", "web"), { recursive: true });
  mkdirSync(join(root, "dist", "runtime"), { recursive: true });
  writeFileSync(join(root, "dist", "web", "index.html"), "");
  writeFileSync(join(root, "dist", "runtime", "runtime.js"), "");
    writeFileSync(join(root, "dist", "runtime", "live.js"), "");
  const tokenFile = join(tempDir(), "settings.api-key.json");
  writeFileSync(tokenFile, JSON.stringify({ env: { CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-" + "x".repeat(40) } }));
  chmodSync(tokenFile, 0o600);
  return {
    root,
    cwd: root,
    env: { VC_CHROME: "/opt/chrome", DISPLAY: ":0" },
    nodeVersion: "v22.1.0",
    platform: "linux",
    tokenFile,
    claudePath: "claude",
    artifactRoot: join(tempDir(), "artifacts"),
    version: async (bin) => (bin === "claude" ? "2.1.0 (Claude Code)" : "Chromium 140"),
    bindLocal: async () => {},
    ...over,
  };
}

const byName = (checks: { name: string; status: string }[]) => Object.fromEntries(checks.map((c) => [c.name, c.status]));

describe("server/doctor.ts", () => {
  it("reports every check ok on a healthy machine and exits 0", async () => {
    const checks = await runChecks(healthy());
    expect(byName(checks)).toEqual({
      "Node.js": "ok",
      Build: "ok",
      "Subscription token": "ok",
      "Claude Code": "ok",
      Chrome: "ok",
      "Artifact folder": "ok",
      "Local port": "ok",
      Browser: "ok",
    });
    const { text, code } = formatChecks(checks);
    expect(code).toBe(0);
    expect(text).toContain("✓ Claude Code         2.1.0 (Claude Code) (claude)");
    expect(text).toContain("All good.");
  });

  it("fails on old Node, a missing build, a missing token and a broken claude, with a fix for each", async () => {
    const d = healthy({ nodeVersion: "v18.13.9", tokenFile: "/nope/settings.api-key.json", version: async () => Promise.reject(new Error("ENOENT\nstack")) });
    d.root = tempDir();
    const checks = await runChecks(d);
    expect(byName(checks)).toMatchObject({ "Node.js": "fail", Build: "fail", "Subscription token": "fail", "Claude Code": "fail", Chrome: "warn" });
    const { text, code } = formatChecks(checks);
    expect(code).toBe(1);
    expect(text).toContain("older than 18.14.0");
    expect(text).toContain("→ Install Claude Code, or set VC_CLAUDE");
    expect(text).toContain("did not run: ENOENT");
    expect(text).not.toContain("stack");
    expect(text).toMatch(/4 problems to fix/);
  });

  it("only warns about Chrome and the browser opener: vc runs without them", async () => {
    const checks = await runChecks(healthy({ env: {}, platform: "linux" }));
    const chrome = checks.find((c) => c.name === "Chrome")!;
    // No VC_CHROME: it looks at the usual paths, which may exist on the test machine.
    expect(["ok", "warn"]).toContain(chrome.status);
    expect(checks.find((c) => c.name === "Browser")).toMatchObject({ status: "warn", fix: expect.stringContaining("--no-open") });
    expect(formatChecks(checks.filter((c) => c.status !== "fail")).code).toBe(0);
  });

  it("names competing credentials without failing, and fails an unwritable artifact folder or port", async () => {
    const file = join(tempDir(), "file");
    writeFileSync(file, "");
    const checks = await runChecks(
      healthy({ env: { VC_CHROME: "/c", DISPLAY: ":0", ANTHROPIC_API_KEY: "k" }, artifactRoot: join(file, "sub"), bindLocal: async () => Promise.reject(new Error("EPERM")) }),
    );
    expect(checks.find((c) => c.name === "Other credentials")).toMatchObject({ status: "ok", detail: expect.stringContaining("ANTHROPIC_API_KEY") });
    expect(byName(checks)).toMatchObject({ "Artifact folder": "fail", "Local port": "fail" });
  });
});
