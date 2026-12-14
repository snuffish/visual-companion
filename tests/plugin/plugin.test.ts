import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AUTO_ALLOWED_TOOLS } from "../../src/server/agent/permissions.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PLUGIN = join(ROOT, "src", "plugin");
const PROMPT = readFileSync(join(ROOT, "src", "server", "agent", "prompt.md"), "utf8");

/** Shared parts the skills read by name (`../_shared/<part>.md`); not a skill. */
const SHARED = "_shared";
const skills = readdirSync(join(PLUGIN, "skills")).filter((d) => d !== SHARED);
const sharedParts = readdirSync(join(PLUGIN, "skills", SHARED)).filter((f) => f.endsWith(".md"));
const headings = new Set([...PROMPT.matchAll(/^#{2,3} (.+)$/gm)].map((m) => m[1]!.trim()));

/** Every *italic* span: each names a heading of the app prompt. */
const italics = (md: string) => [...new Set([...md.matchAll(/(?<![*\w])\*([^*\n]+)\*(?![*\w])/g)].map((m) => m[1]!))];
/** Every `../_shared/<part>.md` the text names. */
const sharedRefs = (md: string) => [...new Set([...md.matchAll(/\.\.\/_shared\/([\w-]+\.md)/g)].map((m) => m[1]!))];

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
    const cited = italics(md);
    expect(cited.length + sharedRefs(md).length).toBeGreaterThan(0);
    for (const c of cited) expect(headings.has(c), `prompt.md has no heading "${c}"`).toBe(true);
    for (const part of sharedRefs(md)) expect(sharedParts, `skills/_shared/${part}`).toContain(part);
  });

  // The repeated rules moved into _shared/ in E1.3: a skill that stops naming its part loses them.
  const USES: Record<string, string[]> = {
    suggest: ["screens.md", "mix.md"],
    redesign: ["screens.md", "resume.md", "mix.md", "record.md"],
    explain: ["screens.md", "graph.md", "cards.md", "record.md"],
    triage: ["screens.md", "resume.md", "cards.md", "record.md"],
    debug: ["screens.md", "resume.md", "cards.md", "mix.md", "record.md"],
    onboard: ["screens.md", "resume.md", "graph.md", "cards.md", "record.md"],
    testgap: ["screens.md", "resume.md", "graph.md", "cards.md", "record.md"],
    postmortem: ["screens.md", "resume.md", "cards.md", "record.md"],
    upgrade: ["screens.md", "resume.md", "cards.md", "record.md"],
    schema: ["screens.md", "resume.md", "graph.md", "cards.md", "record.md"],
    perf: ["screens.md", "resume.md", "cards.md", "record.md"],
    api: ["screens.md", "resume.md", "cards.md", "mix.md", "record.md"],
    circuit: ["screens.md", "resume.md", "graph.md", "cards.md", "record.md"],
  };

  it("every skill folder is in USES, so a new skill states the parts it is built on", () => {
    expect([...skills].sort()).toEqual(Object.keys(USES).sort());
  });
  it.each(Object.entries(USES))("skill %s names the shared parts it relies on", (skill, parts) => {
    const text = readdirSync(join(PLUGIN, "skills", skill))
      .filter((f) => f.endsWith(".md"))
      .map((f) => readFileSync(join(PLUGIN, "skills", skill, f), "utf8"))
      .join("\n");
    for (const part of parts) expect(sharedRefs(text), `${skill} names ../_shared/${part}`).toContain(part);
    for (const part of sharedRefs(text)) expect(sharedParts).toContain(part);
  });

  // Helper files ship in the skill's folder (triage's .graphql, perf's flame.mjs): the plugin is loaded from src/plugin as it is.
  it.each(skills)("skill %s: every file it runs from its folder is there", (skill) => {
    const md = readFileSync(join(PLUGIN, "skills", skill, "SKILL.md"), "utf8");
    for (const m of md.matchAll(/<this skill's folder>\/([\w.-]+)/g)) expect(existsSync(join(PLUGIN, "skills", skill, m[1]!)), `skills/${skill}/${m[1]}`).toBe(true);
  });

  it("_shared is not a skill: no SKILL.md, only Markdown parts", () => {
    expect(existsSync(join(PLUGIN, "skills", SHARED, "SKILL.md"))).toBe(false);
    expect(sharedParts.length).toBeGreaterThan(0);
    expect(readdirSync(join(PLUGIN, "skills", SHARED))).toEqual(sharedParts);
  });

  it.each(sharedParts)("shared part %s: a heading, and its prompt sections and parts are real", (part) => {
    const md = readFileSync(join(PLUGIN, "skills", SHARED, part), "utf8");
    expect(md).toMatch(/^# .+\n\nCovers: /);
    for (const c of italics(md)) expect(headings.has(c), `prompt.md has no heading "${c}"`).toBe(true);
    for (const p of sharedRefs(md)) expect(sharedParts, `skills/_shared/${p}`).toContain(p);
    for (const t of new Set(md.match(/mcp__vc__\w+/g) ?? [])) expect(AUTO_ALLOWED_TOOLS.has(t), t).toBe(true);
  });
});
