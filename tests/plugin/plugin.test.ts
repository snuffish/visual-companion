import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AUTO_ALLOWED_TOOLS } from "../../src/server/agent/permissions.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PLUGIN = join(ROOT, "src", "plugin");
const PROMPT = readFileSync(join(ROOT, "src", "server", "agent", "prompt.md"), "utf8");

const skills = readdirSync(join(PLUGIN, "skills"));

/** The YAML frontmatter's top-level `key: value` pairs. */
function frontmatter(md: string): Record<string, string> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(md);
  if (!m) return {};
  return Object.fromEntries(m[1]!.split("\n").flatMap((l) => (/^([\w-]+):\s*(.+)$/.exec(l) ? [[RegExp.$1, RegExp.$2.trim()]] : [])));
}

describe("bundled plugin", () => {
  it("plugin.json names the plugin vc", () => {
    const manifest = JSON.parse(readFileSync(join(PLUGIN, ".claude-plugin", "plugin.json"), "utf8")) as { name?: string };
    expect(manifest.name).toBe("vc");
  });

  it("brings no hooks and no MCP servers: nothing runs in a folder the user did not trust", () => {
    expect(existsSync(join(PLUGIN, "hooks"))).toBe(false);
    expect(existsSync(join(PLUGIN, ".mcp.json"))).toBe(false);
    const manifest = JSON.parse(readFileSync(join(PLUGIN, ".claude-plugin", "plugin.json"), "utf8")) as Record<string, unknown>;
    expect(manifest).not.toHaveProperty("hooks");
    expect(manifest).not.toHaveProperty("mcpServers");
  });

  it.each(skills)("skill %s: frontmatter, tool names and prompt sections are real", (skill) => {
    const md = readFileSync(join(PLUGIN, "skills", skill, "SKILL.md"), "utf8");
    const fm = frontmatter(md);
    expect(fm.name).toBe(skill);
    expect(fm.description?.length).toBeGreaterThan(20);

    const tools = [...new Set(md.match(/mcp__vc__\w+/g) ?? [])];
    expect(tools.length).toBeGreaterThan(0);
    for (const t of tools) expect(AUTO_ALLOWED_TOOLS.has(t), t).toBe(true);

    // Every *italic* span names a heading of the app prompt.
    const headings = new Set([...PROMPT.matchAll(/^#{2,3} (.+)$/gm)].map((m) => m[1]!.trim()));
    const cited = [...new Set([...md.matchAll(/(?<![*\w])\*([^*\n]+)\*(?![*\w])/g)].map((m) => m[1]!))];
    expect(cited.length).toBeGreaterThan(0);
    for (const c of cited) expect(headings.has(c), `prompt.md has no heading "${c}"`).toBe(true);
  });
});
