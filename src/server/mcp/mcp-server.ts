import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { checkScreenResult } from "../session/caps.js";
import type { SessionFiles } from "../session/session-files.js";
import { followedRecommendation, readResultsLog, writeDecisions } from "../decisions/decisions.js";
import { latestRecords, readRecordFile, saveSkillRecord, SKILL_RECORD_NAME } from "../decisions/skill-records.js";
import { appSessionDirs } from "../screens/screen-log.js";
import { cardHash } from "../../shared/card-hash.js";
import type { ScreenResult } from "../../shared/protocol.js";
import { CARD_URI, cardUri, MCP_APP_MIME } from "./card-document.js";
import { listSkills, skillPrompt } from "./skills.js";

/** The MCP Apps extension a host lists in its `capabilities.extensions` when it renders `ui://` resources. */
export const UI_EXTENSION = "io.modelcontextprotocol/ui";
/** `via` on the result lines `vc mcp` writes, so the decision log tells host cards from vc's screens. */
export const VIA_MCP = "vc mcp";
export type McpDeps = {
  files: SessionFiles;
  /** The card resource's html (cardDocument); read once, at start, for the resource's URI (cardUri). */
  cardHtml: () => string;
  /** The commit HEAD is at, for result and record lines; null outside git. */
  head?: () => Promise<string | null>;
  now?: () => number;
  /** vc's plugin folder (`src/plugin`): its skills become prompts. Left out, the server offers none. */
  pluginDir?: string;
  /** Also offers each card in a running vc's inbox (E2.4); left out, cards are only in the host. */
  inbox?: InboxFn;
  /** The decision records behind a file (vc's `why`, for the project folder). Left out, no `why` tool. */
  why?: (input: { path: string; line?: number }) => Promise<unknown>;
};

/**
 * A card this server showed. `answered`: where the user sent it, the card in the host (`here`) or its
 * copy in vc's inbox (`vc`). `inVc`: vc holds a copy (or is being asked to). `delivered`: an answer from
 * vc has reached Claude, through the View's message. `draft`: the user's unsent work on the card, which
 * the card saves as it changes and gets back if the host rebuilds its frame.
 */
type Card = { file: string; html: string; answered: "here" | "vc" | null; inVc: boolean; vcResult?: unknown; delivered: boolean; stopVc?: AbortController; draft?: CardDraft };

/** A card's unsent work: the runtime's state report and the bar's note. */
type CardDraft = { state: Record<string, unknown>; note: string };

/** The largest draft kept, as JSON characters: room for a card's fields, comments and drawings. */
const MAX_DRAFT = 500_000;

/**
 * vc's inbox (E2.4): puts the card's saved file in the inbox of the vc running for the project and
 * resolves with its answer (`vc show`'s JSON), or null when no single vc runs or it gave no answer.
 * Aborting the signal withdraws the card from vc.
 */
export type InboxFn = (path: string, signal: AbortSignal) => Promise<{ status?: string; result?: unknown; [key: string]: unknown } | null>;

const text = (v: unknown, isError = false): CallToolResult => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }], ...(isError ? { isError: true } : {}) });

const SCREEN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.html$/;
const INSTRUCTIONS = readFileSync(join(import.meta.dirname, "..", "..", "..", "src", "server", "mcp", "instructions.md"), "utf8");

const SHOW_CARD_DESCRIPTION = [
  "Show the user a card (an HTML fragment in vc's screen markup: choices, fields, sliders, ranks, a recommendation) inline in this chat.",
  "It returns {status: \"shown\"} at once; the user's answer arrives later as their next chat message, as JSON.",
  "Never reuse a file name. The markup is in this server's instructions.",
].join(" ");

/**
 * `vc mcp`'s tools for an MCP Apps host. A card's picks are logged in the same `.visual-companion`
 * folder as vc's own screens (results.jsonl, decisions.md, the card under content/), so `vc decisions`
 * and a later vc session see them. One server per host connection: the cards it showed live in memory.
 */
export function createMcpServer(deps: McpDeps): McpServer {
  const { files } = deps;
  const now = deps.now ?? Date.now;
  const head = async () => (deps.head ? deps.head().catch(() => null) : null);
  const server = new McpServer({ name: "vc", version: "0.1.0" }, { instructions: INSTRUCTIONS });
  /** This build's card URI: a rebuild (and a server restart) gives hosts a URI they have not cached. */
  const cardResourceUri = cardUri(deps.cardHtml());
  /** Cards this server showed, by file name and the hash of their html: only these may be answered. */
  const cards = new Map<string, Card>();
  const rendersApps = () => {
    const ext = (server.server.getClientCapabilities() as { extensions?: Record<string, { mimeTypes?: string[] }> } | undefined)?.extensions?.[UI_EXTENSION];
    return Boolean(ext?.mimeTypes?.includes(MCP_APP_MIME));
  };

  server.registerTool(
    "show_card",
    {
      title: "Show a vc card",
      description: SHOW_CARD_DESCRIPTION,
      inputSchema: z.object({
        file: z.string().describe('New file name for this card, e.g. "debug-cart-total-hypotheses.html"'),
        html: z.string().max(200_000).describe("HTML fragment for the card, in vc's screen markup"),
      }),
      _meta: { ui: { resourceUri: cardResourceUri, visibility: ["model", "app"] } },
    },
    // No call waits for Send: Claude desktop gives a card its html only once the call has returned,
    // so a call held until Send left the card empty (docs/plans/real-session-checks-e2-spike.md, Check 3).
    async ({ file, html }) => {
      // Spec, "Server Behavior": a host that does not render MCP Apps gets a text answer, not a card it cannot show.
      if (!rendersApps())
        return text(`This host does not show MCP App cards (it did not list ${UI_EXTENSION}). Ask the user in chat instead, or have them run vc, where screens show in its own pane.`, true);
      if (!SCREEN_NAME.test(file)) return text(`file must look like "layout-v2.html" (letters, digits, - and _), got "${file}"`, true);
      const key = cardKey(file, cardHash(html));
      let path: string;
      try {
        path = files.writeScreen(file, html);
      } catch (e) {
        return text((e as Error).message, true);
      }
      const c: Card = { file, html, answered: null, inVc: false, delivered: false };
      cards.set(key, c);
      if (deps.inbox) offerToVc(c, path, deps.inbox);
      return text({ status: "shown", file, note: "The card is in the user's chat. Their answer reaches you as their next message." });
    },
  );

  server.registerTool(
    "submit_card",
    {
      description: "A card's Send (the card itself calls it; not for the model).",
      inputSchema: z.object({ file: z.string().max(100), card: z.string().max(16), result: z.record(z.string(), z.unknown()) }),
      _meta: { ui: { resourceUri: cardResourceUri, visibility: ["app"] } },
    },
    async ({ file, card: hash, result }) => {
      const card = cardKey(file, hash);
      const c = cards.get(card);
      if (!c) return text("That card was not shown by this server; nothing was saved.", true);
      if (c.answered) return text(c.answered === "vc" ? "That card was answered in vc already." : "That card was answered already.", true);
      const checked = checkScreenResult(result);
      if (!checked.ok) return text(checked.error, true);
      const v = checked.value;
      // Taken before the first await, so a second Send (a double click, a rebuilt frame) is refused above.
      c.answered = "here";
      // The line is on disk before anything reaches Claude, as for vc's own screens.
      try {
        files.writeResult({ screen: c.file, ...v, followedRecommendation: followedRecommendation(v.choices, v.recommended), head: await head(), via: VIA_MCP, timestamp: now() });
      } catch (e) {
        // Nothing was saved: the card can be sent again.
        c.answered = null;
        throw e;
      }
      try {
        writeDecisions(files.dir, files.inherited);
      } catch (e) {
        process.stderr.write(`vc mcp: could not write decisions.md: ${(e as Error).message}\n`);
      }
      delete c.draft;
      // Answered here: the copy in vc's inbox is withdrawn (vc cancels it as the caller's gone).
      c.stopVc?.abort();
      // The View sends the answer to the chat once this returns.
      return text({ ok: true });
    },
  );

  /** The copy in vc's inbox: its answer, when it comes first, answers the card here too. */
  function offerToVc(c: Card, path: string, inbox: InboxFn): void {
    const ac = new AbortController();
    c.stopVc = ac;
    c.inVc = true;
    inbox(path, ac.signal).then(
      (out) => {
        c.inVc = false;
        // vc logged the pick in its own session; nothing is written here.
        if (c.answered || out?.status !== "sent" || !out.result) return;
        c.answered = "vc";
        c.vcResult = out.result;
        delete c.draft;
      },
      () => {
        c.inVc = false;
      },
    );
  }

  server.registerTool(
    "card_status",
    {
      description: "Whether a card was answered, here or in vc's inbox (the card itself calls it; not for the model).",
      inputSchema: z.object({ file: z.string().max(100), card: z.string().max(16) }),
      _meta: { ui: { resourceUri: cardResourceUri, visibility: ["app"] } },
      annotations: { readOnlyHint: true },
    },
    async ({ file, card: hash }) => {
      const c = cards.get(cardKey(file, hash));
      if (!c) return text("That card was not shown by this server.", true);
      // Unanswered: the card's saved work, for a card the host has rebuilt.
      if (c.answered !== "vc") return text({ answered: c.answered, inVc: c.inVc, ...(c.answered === null && c.draft ? { draft: c.draft } : {}) });
      // An answer from vc goes to the chat once, through the View that asks first. Every View gets the
      // result, so one whose host refused the first post can offer Post to chat.
      const deliver = !c.delivered;
      c.delivered = true;
      // In the host's log for this server: which card copy was handed the answer to post.
      process.stderr.write(`vc mcp: ${c.file} was answered in vc; ${deliver ? "handed to the card that asked, to post to the chat" : "a card asked again after it was handed out"}\n`);
      return text({ answered: c.answered, inVc: c.inVc, ...(deliver ? { deliver: true } : {}), result: c.vcResult });
    },
  );

  // A host may rebuild a card's frame while it waits for Send (Claude desktop's Code tab does when the
  // chat re-renders), and the spec leaves state persistence out, so the card keeps its draft here.
  server.registerTool(
    "save_draft",
    {
      description: "A card's unsent work, saved as it changes (the card itself calls it; not for the model).",
      inputSchema: z.object({
        file: z.string().max(100),
        card: z.string().max(16),
        draft: z.object({ state: z.record(z.string(), z.unknown()), note: z.string() }),
      }),
      _meta: { ui: { resourceUri: cardResourceUri, visibility: ["app"] } },
      annotations: { idempotentHint: true },
    },
    async ({ file, card: hash, draft }) => {
      const c = cards.get(cardKey(file, hash));
      if (!c) return text("That card was not shown by this server.", true);
      if (c.answered) return text("That card was answered already; its draft is not kept.", true);
      if (JSON.stringify(draft).length > MAX_DRAFT) return text(`The draft is over ${MAX_DRAFT} characters; it was not saved.`, true);
      c.draft = { state: draft.state, note: draft.note };
      return text({ saved: true });
    },
  );

  // This build's URI, and the plain one that cards shown before the hash still name: both serve this build.
  for (const [name, uri] of [["vc card", cardResourceUri], ["vc card (unversioned)", CARD_URI]] as const) {
    server.registerResource(name, uri, { mimeType: MCP_APP_MIME, description: "A vc card: vc's screen runtime and a Send bar" }, async () => ({
      contents: [{ uri, mimeType: MCP_APP_MIME, text: deps.cardHtml(), _meta: { ui: { prefersBorder: true } } }],
    }));
  }

  server.registerTool(
    "save_skill_record",
    {
      description: [
        "Save a vc skill's record: a Markdown note of what was asked, decided and left open, for the user and for a later run of the skill.",
        "Writes <skill>-<slug>.md in this repository's vc folder; a later call for the same skill and slug replaces it.",
        'skill and slug: 1 to 40 of a-z, 0-9 and -. markdown: at most 64 KB. Returns {status: "saved" | "replaced", file}.',
      ].join(" "),
      inputSchema: z.object({ skill: z.string().describe('The skill\'s name, e.g. "triage"'), slug: z.string().describe('What this run is about, e.g. "42"'), markdown: z.string().describe("The whole record") }),
    },
    async (input) => {
      try {
        const { status, file } = saveSkillRecord(files, input, await head(), now());
        return text({ status, file });
      } catch (e) {
        return text((e as Error).message, true);
      }
    },
  );

  server.registerTool(
    "read_skill_record",
    {
      description: "Read the latest record a vc skill saved for this skill and slug in this repository, from vc or from a host. Returns {found: true, file, saved, head, markdown} or {found: false}.",
      inputSchema: z.object({ skill: z.string().describe('The skill\'s name, e.g. "triage"'), slug: z.string().describe("The slug it was saved under") }),
      annotations: { readOnlyHint: true },
    },
    async ({ skill, slug }) => {
      try {
        return text(readRepoRecord(files.root, skill, slug));
      } catch (e) {
        return text((e as Error).message, true);
      }
    },
  );

  if (deps.why) {
    const why = deps.why;
    server.registerTool(
      "why",
      {
        description: [
          "Read-only: the active decision records (docs/decisions/*.json) that own a file, newest first, with what the user picked,",
          "the recommendation, scores, comments and the contract rows that show up in the file. With line: only records whose build wrote that line (git blame).",
          "Call it before you change a file a record may own.",
        ].join(" "),
        inputSchema: z.object({
          path: z.string().describe("The file, relative to the project folder or absolute"),
          line: z.number().int().min(1).optional().describe("A line of it: only records whose build wrote that line"),
        }),
        annotations: { readOnlyHint: true },
      },
      async (input) => {
        try {
          return text(await why(input));
        } catch (e) {
          return text((e as Error).message, true);
        }
      },
    );
  }

  if (deps.pluginDir) {
    const pluginDir = deps.pluginDir;
    for (const skill of listSkills(pluginDir)) {
      server.registerPrompt(
        skill.name,
        {
          title: `/vc:${skill.name}${skill.host ? "" : " (vc only)"}`,
          description: skill.host ? skill.description : `Runs only in vc's own app. ${skill.description}`,
          argsSchema: z.object({ request: z.string().optional().describe(skill.argumentHint ? `What to work on: ${skill.argumentHint}` : "What to work on") }),
        },
        ({ request }) => ({ messages: [{ role: "user", content: { type: "text", text: skillPrompt(pluginDir, skill.name, request) } }] }),
      );
    }
  }

  return server;
}

/** A shown card's key: its file name (never reused) and the hash of the html the View got. */
const cardKey = (file: string, hash: string) => `${file}\0${hash}`;

/**
 * The repository's latest record for a skill and slug, from any vc session or `vc mcp` run. vc reads
 * only its session's lineage; a host has no Claude session vc knows, so the newest record wins.
 */
export function readRepoRecord(root: string, skill: string, slug: string) {
  const name = SKILL_RECORD_NAME;
  if (!name.test(skill)) throw new Error(`skill must be 1 to 40 of a-z, 0-9 and -, got ${JSON.stringify(skill)}`);
  if (!name.test(slug)) throw new Error(`slug must be 1 to 40 of a-z, 0-9 and -, got ${JSON.stringify(slug)}`);
  const lines = appSessionDirs([root])
    .flatMap((d) => readResultsLog(d))
    .sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0));
  const line = latestRecords(lines).find((l) => l.skill === skill && l.slug === slug);
  const markdown = line ? readRecordFile(line, [root]) : null;
  if (!line || markdown === null) return { found: false as const, skill, slug };
  return { found: true as const, skill, slug, file: basename(line.path), saved: new Date(line.timestamp).toISOString(), head: line.head, markdown };
}
