import { readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import { createMcpServer } from "../../../src/server/mcp/mcp-server.js";
import { HOST_SKILLS, listSkills, skillPrompt, VC_ONLY_SKILLS } from "../../../src/server/mcp/skills.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const PLUGIN = join(import.meta.dirname, "..", "..", "..", "src", "plugin");
const skillDirs = readdirSync(join(PLUGIN, "skills")).filter((d) => d !== "_shared");

const open: Client[] = [];
afterEach(async () => {
  for (const c of open.splice(0)) await c.close();
});

async function connect(deps: { pluginDir?: string; why?: (i: { path: string; line?: number }) => Promise<unknown> } = { pluginDir: PLUGIN }) {
  const files = new SessionFiles(tempDir(), "mcp-skills");
  const server = createMcpServer({ files, cardHtml: () => "", ...deps });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(b);
  open.push(client);
  return client;
}

describe("vc mcp skills as prompts", () => {
  it("every skill of the plugin is either served to hosts or marked vc-only", () => {
    expect([...HOST_SKILLS, ...VC_ONLY_SKILLS].sort()).toEqual([...skillDirs].sort());
    expect(listSkills(PLUGIN).filter((s) => s.host).map((s) => s.name)).toEqual([...HOST_SKILLS].sort());
  });

  it.each(HOST_SKILLS)("%s: a host prompt with vc's names mapped and its shared parts inlined", (name) => {
    const text = skillPrompt(PLUGIN, name, "the request");
    expect(text).toMatch(new RegExp(`^# Running vc's /vc:${name} in this host`));
    expect(text).toContain("show_card({file, html})");
    // Nothing left that only resolves in vc: its tool prefix, or a path relative to the plugin folder.
    expect(text).not.toMatch(/mcp__vc__/);
    expect(text).not.toMatch(/\.\.\//);
    // Every shared part it names is in the prompt, once.
    for (const part of [...text.matchAll(/the shared part `([\w-]+\.md)`/g)].map((m) => m[1]!)) {
      expect(text.split(`# Shared part: ${part}`).length - 1, part).toBe(1);
    }
    // Claude Code passes only the first word: the note says the request is the whole command line.
    expect(text.trimEnd().endsWith("**Arguments:** the request\n\nA host may pass only the first word of the request: if the user typed more after the command, the request is all of it.")).toBe(true);
  });

  it("the server's instructions name exactly the skills it serves", async () => {
    const { readFileSync } = await import("node:fs");
    const md = readFileSync(join(PLUGIN, "..", "server", "mcp", "instructions.md"), "utf8");
    const line = md.split("\n").find((l) => l.startsWith("This server also offers vc's skills as prompts"))!;
    expect([...line.matchAll(/`([a-z-]+)`/g)].map((m) => m[1]).slice(0, HOST_SKILLS.length)).toEqual([...HOST_SKILLS]);
    for (const name of VC_ONLY_SKILLS) expect(line).toContain(`\`${name}\``);
  });

  it("with no arguments, the prompt takes a request typed after the command, else says to ask for it", () => {
    expect(skillPrompt(PLUGIN, "debug")).toContain("**Arguments:** none. A host may pass only the first word of the request: if the user typed more after the command, the request is all of it. Otherwise ask in chat");
  });

  it("a skill's own files and another skill's are named by their path on this machine", () => {
    const upgrade = skillPrompt(PLUGIN, "upgrade");
    expect(upgrade).toContain(join(PLUGIN, "skills", "debug", "SKILL.md"));
    expect(skillPrompt(PLUGIN, "perf")).toContain(`\`${join(PLUGIN, "skills", "perf")}\``);
  });

  it("circuit's prompt runs its writer from the skill folder, which holds it", () => {
    const text = skillPrompt(PLUGIN, "circuit");
    const dir = join(PLUGIN, "skills", "circuit");
    expect(text).toContain(`\`${dir}\``);
    for (const cmd of ["validate", "write", "check"]) expect(text).toContain(`node <this skill's folder>/schematic.mjs ${cmd}`);
    expect(readdirSync(dir)).toContain("schematic.mjs");
  });

  it.each(VC_ONLY_SKILLS)("%s: the prompt says to run it in vc", (name) => {
    expect(skillPrompt(PLUGIN, name)).toMatch(new RegExp(`runs only in Visual Companion's own app.*type \`/vc:${name}\` there`));
  });

  it("lists the skills as prompts with one optional argument, and gets one", async () => {
    const client = await connect();
    const prompts = (await client.listPrompts()).prompts;
    expect(prompts.map((p) => p.name).sort()).toEqual([...skillDirs].sort());
    const debug = prompts.find((p) => p.name === "debug")!;
    expect(debug.title).toBe("/vc:debug");
    expect(debug.arguments).toEqual([expect.objectContaining({ name: "request", required: false })]);
    expect(prompts.find((p) => p.name === "redesign")!.title).toBe("/vc:redesign (vc only)");
    const got = await client.getPrompt({ name: "debug", arguments: { request: "cart total is 0" } });
    const msg = got.messages[0]!;
    expect(msg.role).toBe("user");
    expect((msg.content as { text: string }).text).toContain("**Arguments:** cart total is 0");
  });

  it("why is offered only when vc mcp wires it, and passes path and line through", async () => {
    expect((await (await connect({})).listTools()).tools.map((t) => t.name)).not.toContain("why");
    const calls: unknown[] = [];
    const client = await connect({ why: async (i) => (calls.push(i), { entries: [] }) });
    const r = (await client.callTool({ name: "why", arguments: { path: "src/a.ts", line: 3 } })) as { content: { text: string }[] };
    expect(JSON.parse(r.content[0]!.text)).toEqual({ entries: [] });
    expect(calls).toEqual([{ path: "src/a.ts", line: 3 }]);
    const bad = await connect({ why: async () => Promise.reject(new Error("not inside the repository")) });
    expect(((await bad.callTool({ name: "why", arguments: { path: "/etc/x" } })) as { isError?: boolean }).isError).toBe(true);
  });
});
