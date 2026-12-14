import { query, type SDKUserMessage, type SettingSource } from "@anthropic-ai/claude-agent-sdk";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildSdkEnv, loadToken } from "../../src/server/cli/env.js";
import { claudePath } from "../../src/server/cli/main.js";

/**
 * Starts a real Claude Code child with the bundled plugin and reads its command list. The prompt never
 * yields, so no model turn runs and no tokens are spent. Needs `claude` and the token file: CI has neither.
 * Run it with `VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts`.
 */
const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "plugin");

async function* never(): AsyncIterable<SDKUserMessage> {
  await new Promise<void>(() => {});
}

// An untrusted folder: no project settings, nothing of this repo's own .claude/.
const cwd = mkdtempSync(join(tmpdir(), "vc-plugin-smoke-"));
afterAll(() => rmSync(cwd, { recursive: true, force: true }));

async function commandsWith(settingSources: SettingSource[]): Promise<string[]> {
  const q = query({
    prompt: never(),
    options: {
      pathToClaudeCodeExecutable: claudePath(),
      env: buildSdkEnv(process.env, loadToken()),
      cwd,
      settingSources,
      plugins: [{ type: "local", path: PLUGIN, skipMcpDiscovery: true }],
    },
  });
  try {
    return (await q.supportedCommands()).map((c) => c.name);
  } finally {
    q.close();
  }
}

describe.runIf(process.env.VC_PLUGIN_SMOKE === "1")("bundled plugin loads in a real session", () => {
  it.each([[["user"]], [["user", "project", "local"]]] as SettingSource[][][])("lists /vc:redesign, /vc:explain, /vc:triage, /vc:suggest, /vc:debug, /vc:onboard, /vc:testgap, /vc:postmortem, /vc:upgrade, /vc:schema, /vc:circuit, /vc:perf and /vc:api with settingSources %j", async (sources) => {
    const names = await commandsWith(sources);
    const ours = names.filter((n) => n.startsWith("vc:"));
    console.log(`settingSources ${JSON.stringify(sources)}: ${ours.join(", ") || "(no vc: command)"}`);
    expect(ours).toContain("vc:redesign");
    expect(ours).toContain("vc:explain");
    expect(ours).toContain("vc:triage");
    expect(ours).toContain("vc:suggest");
    expect(ours).toContain("vc:debug");
    expect(ours).toContain("vc:onboard");
    expect(ours).toContain("vc:testgap");
    expect(ours).toContain("vc:postmortem");
    expect(ours).toContain("vc:upgrade");
    expect(ours).toContain("vc:schema");
    expect(ours).toContain("vc:circuit");
    expect(ours).toContain("vc:perf");
    expect(ours).toContain("vc:api");
    // `skills/_shared/` holds the parts the skills read; it has no SKILL.md and is not a command.
    expect(names.filter((n) => n.includes("_shared"))).toEqual([]);
  }, 60_000);
});
