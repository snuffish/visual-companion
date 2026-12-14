import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * vc's skills as MCP prompts for a host (E2.3). Each prompt is built when the host asks for it from the
 * same `src/plugin/skills/<name>/SKILL.md` and `_shared/` parts vc loads, with a preamble that maps vc's
 * pane, tools and prompt sections onto `vc mcp`'s. There is no second copy of a skill to keep in step.
 */

/** Skills whose screens are cards a host can show: served as prompts. */
export const HOST_SKILLS = ["circuit", "debug", "explain", "onboard", "perf", "postmortem", "schema", "suggest", "testgap", "triage", "upgrade"] as const;
/**
 * Skills that need what only vc has: mockups, the build contract and Compare (`redesign`); the build
 * contract and its check board (`api`). Their prompts say to run them in vc.
 */
export const VC_ONLY_SKILLS = ["redesign", "api"] as const;

const SHARED = "_shared";

export type SkillInfo = { name: string; description: string; argumentHint: string | null; host: boolean };

function frontmatter(md: string): Record<string, string> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(md);
  if (!m) return {};
  const out: Record<string, string> = {};
  for (const l of m[1]!.split("\n")) {
    const kv = /^([\w-]+):\s*(.+)$/.exec(l);
    if (kv) out[kv[1]!] = kv[2]!.trim().replace(/^"(.*)"$/, "$1");
  }
  return out;
}

const body = (md: string) => md.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
const read = (pluginDir: string, ...p: string[]) => readFileSync(join(pluginDir, "skills", ...p), "utf8");

/** Every skill of the plugin with its frontmatter, in a stable order. */
export function listSkills(pluginDir: string): SkillInfo[] {
  return readdirSync(join(pluginDir, "skills"))
    .filter((d) => d !== SHARED && existsSync(join(pluginDir, "skills", d, "SKILL.md")))
    .sort()
    .map((name) => {
      const fm = frontmatter(read(pluginDir, name, "SKILL.md"));
      return { name, description: fm.description ?? name, argumentHint: fm["argument-hint"] ?? null, host: (HOST_SKILLS as readonly string[]).includes(name) };
    });
}

const sharedRefs = (md: string) => [...new Set([...md.matchAll(/\.\.\/_shared\/([\w-]+\.md)/g)].map((m) => m[1]!))];

/** The shared parts a text names, and the parts those name, in the order first named. */
function sharedClosure(pluginDir: string, md: string): string[] {
  const out: string[] = [];
  const queue = sharedRefs(md);
  while (queue.length) {
    const part = queue.shift()!;
    if (out.includes(part) || !existsSync(join(pluginDir, "skills", SHARED, part))) continue;
    out.push(part);
    queue.push(...sharedRefs(read(pluginDir, SHARED, part)));
  }
  return out;
}

/** vc's tool names as `vc mcp` names them; the rest of the text stays as vc's. */
const TOOL_NAMES: [RegExp, string][] = [
  [/mcp__vc__show_screen/g, "show_card"],
  [/mcp__vc__(\w+)/g, "$1"],
];

/** A skill's or part's text for a host: vc's tool names mapped, `../_shared/` and sibling paths resolved. */
function adapt(text: string, skillsDir: string): string {
  let t = text;
  for (const [re, to] of TOOL_NAMES) t = t.replace(re, to);
  t = t.replace(/`\.\.\/_shared\/([\w-]+\.md)`/g, "the shared part `$1` (below)");
  t = t.replace(/\.\.\/_shared\/([\w-]+\.md)/g, "the shared part `$1` (below)");
  // Another skill's file (`../debug/SKILL.md`): its path on this machine.
  t = t.replace(/\.\.\/([\w-]+)\/([\w.-]+)/g, (_m, skill: string, file: string) => join(skillsDir, skill, file));
  return t;
}

function hostNotes(name: string, skillDir: string): string {
  return [
    `# Running vc's /vc:${name} in this host`,
    "",
    "This is Visual Companion's skill below, written for vc's own app. Here it runs through vc's MCP server (`vc mcp`). Follow it with these differences:",
    "",
    "- **Screens are cards.** Show each screen with `show_card({file, html})`; vc's pane, its inbox and **Send to Claude** are the card in this chat and its own Send button. A step that waits for Send waits for the user's next message: it starts `My answer to the card <file>:` and holds the result JSON. Stop after you show a card; never guess its answer.",
    "- **Prompt sections.** Names in italics (*show_screen*, *Markup*, *Every option screen carries a recommendation*, *Decision records*) are sections of vc's own system prompt. Here this server's instructions hold the card markup and the recommendation rule; follow those.",
    "- **No live boards.** `update_screen` does not exist here, and a card cannot change once shown. Where the skill keeps a `wait: false` board current, say in chat what the board would show as you go, and show the board's closing question as a card of its own (its file name with the next `-vN`).",
    "- **Records and decisions.** `why`, `save_skill_record` and `read_skill_record` are this server's tools and read and write the same files vc does. `read_skill_record` returns the repository's newest record for the skill and slug. Skip reading `decisions.md`: the record and `why` give a resume what it needs.",
    "- **No edit gate.** vc stops edits after a mixed pick until the combined screen is sent, and offers `skip_combined_mockup`. Neither exists here: follow the mix rule yourself and build nothing from a mix before the user has sent the combined card.",
    "- **Commands and files.** vc's approval cards are this host's own tool approvals. Read files and run commands with this host's tools. If it has none, tell the user the exact command, ask them to paste its output, and go on from that.",
    `- **This skill's folder** is \`${skillDir}\`: files the skill names in its folder are there.`,
  ].join("\n");
}

/**
 * Claude Code splits the text after a prompt's command on whitespace, one word per declared argument
 * (code.claude.com/docs/en/mcp, "Execute MCP prompts"), so `request` gets only the first word. The whole
 * command line still reaches the model in the user's message (real-session-checks-e2-spike.md, Check 8).
 */
const ARGS_NOTE = "A host may pass only the first word of the request: if the user typed more after the command, the request is all of it.";

/** The prompt text for a skill a host can run: host notes, the skill, its shared parts, the arguments. */
export function skillPrompt(pluginDir: string, name: string, args?: string): string {
  const skills = listSkills(pluginDir);
  const info = skills.find((s) => s.name === name);
  if (!info) throw new Error(`vc has no skill ${name}`);
  const skillsDir = resolve(pluginDir, "skills");
  if (!info.host) return vcOnlyText(name);
  const md = read(pluginDir, name, "SKILL.md");
  const parts = sharedClosure(pluginDir, md);
  const sections = [
    hostNotes(name, join(skillsDir, name)),
    "---",
    adapt(body(md), skillsDir),
    ...parts.map((p) => `---\n\n# Shared part: ${p}\n\n${adapt(body(read(pluginDir, SHARED, p)), skillsDir)}`),
    "---",
    args?.trim()
      ? `**Arguments:** ${args.trim()}\n\n${ARGS_NOTE}`
      : `**Arguments:** none. ${ARGS_NOTE} Otherwise ask in chat for what the skill's arguments name, as its opening says, and wait for the answer.`,
  ];
  return sections.join("\n\n") + "\n";
}

function vcOnlyText(name: string): string {
  return [
    `/vc:${name} runs only in Visual Companion's own app: it needs mockups, the build contract and its checks, which a card in this host cannot show.`,
    `Tell the user to start \`vc\` in the project folder and type \`/vc:${name}\` there. Do not try to run it here.`,
  ].join(" ");
}
