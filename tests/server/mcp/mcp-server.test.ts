import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cardDocument, CARD_URI, cardUri, MCP_APP_MIME, runtimeWithoutAutostart } from "../../../src/server/mcp/card-document.js";
import { createMcpServer, readRepoRecord, UI_EXTENSION, VIA_MCP, type InboxFn } from "../../../src/server/mcp/mcp-server.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { cardHash } from "../../../src/shared/card-hash.js";
import { HOST_TOKENS } from "../../../src/shared/host-tokens.js";
import { tempDir } from "../helpers.js";

const CARD = `<div class="options"><div class="option" data-choice="a"><h3>A <span class="recommended" data-confidence="medium">Recommended</span></h3></div><div class="option" data-choice="b"><h3>B</h3></div></div>`;
const RESULT = { choices: ["a"], fields: {}, ranks: {}, sliders: {}, comments: [], message: "", recommended: ["a"], confidence: "medium", labels: { a: "A" } };

type Text = { content: { type: string; text: string }[]; isError?: boolean };
const json = (r: unknown) => JSON.parse((r as Text).content[0]!.text);

const open: Client[] = [];
afterEach(async () => {
  for (const c of open.splice(0)) await c.close();
});

/** A server on `root` and a client that does (or does not) say it renders MCP Apps. */
async function connect(root: string, apps = true, id = "mcp-test", inbox?: InboxFn, head: () => Promise<string | null> = async () => "abc123") {
  const files = new SessionFiles(root, id);
  files.session = id;
  const server = createMcpServer({ files, cardHtml: () => "<!DOCTYPE html><p>card</p>", head, now: () => 1_700_000_000_000, ...(inbox ? { inbox } : {}) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test-host", version: "0" }, { capabilities: apps ? { extensions: { [UI_EXTENSION]: { mimeTypes: [MCP_APP_MIME] } } } : {} });
  await client.connect(b);
  open.push(client);
  return { client, files };
}

describe("vc mcp server", () => {
  it("lists show_card with its ui:// resource and submit_card as app-only, and serves the card", async () => {
    const { client } = await connect(tempDir());
    const tools = (await client.listTools()).tools;
    const show = tools.find((t) => t.name === "show_card")!;
    // The URI carries the card document's hash, so a host's cache misses after a rebuild.
    const uri = cardUri("<!DOCTYPE html><p>card</p>");
    expect(uri).toMatch(/^ui:\/\/vc\/card\/[0-9a-f]{12}$/);
    expect(show._meta).toEqual({ ui: { resourceUri: uri, visibility: ["model", "app"] } });
    expect(tools.find((t) => t.name === "submit_card")!._meta).toEqual({ ui: { resourceUri: uri, visibility: ["app"] } });
    expect(tools.map((t) => t.name).sort()).toEqual(["card_status", "read_skill_record", "save_draft", "save_skill_record", "show_card", "submit_card"]);
    expect(tools.find((t) => t.name === "card_status")!._meta).toEqual({ ui: { resourceUri: uri, visibility: ["app"] } });
    expect(tools.find((t) => t.name === "save_draft")!._meta).toEqual({ ui: { resourceUri: uri, visibility: ["app"] } });
    // The plain URI, which cards shown before the hash name, serves the same card.
    for (const u of [uri, CARD_URI]) {
      const res = (await client.readResource({ uri: u })).contents[0] as { uri: string; mimeType: string; text: string };
      expect(res).toMatchObject({ uri: u, mimeType: MCP_APP_MIME, text: "<!DOCTYPE html><p>card</p>" });
    }
    expect(cardUri("<!DOCTYPE html><p>card v2</p>")).not.toBe(uri);
    expect(client.getInstructions()).toContain("show_card({file, html})");
  });

  it("tells a host that renders no MCP Apps to ask in chat instead", async () => {
    const { client, files } = await connect(tempDir(), false);
    const r = (await client.callTool({ name: "show_card", arguments: { file: "a.html", html: CARD } })) as Text;
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain(UI_EXTENSION);
    expect(readdirSync(files.content)).toEqual([]);
  });

  it("wait false: shows at once; only a card it showed, with a valid result, is logged, once", async () => {
    const { client, files } = await connect(tempDir());
    expect(json(await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } }))).toMatchObject({ status: "shown", file: "pick.html" });
    expect(readFileSync(join(files.content, "pick.html"), "utf8")).toBe(CARD);
    const submit = (args: Record<string, unknown>) => client.callTool({ name: "submit_card", arguments: { file: "pick.html", card: cardHash(CARD), result: RESULT, ...args } }) as Promise<Text>;

    expect((await submit({ card: cardHash("<p>other</p>") })).isError).toBe(true);
    expect((await submit({ file: "other.html" })).isError).toBe(true);
    const bad = await submit({ result: { ...RESULT, choices: "a" } });
    expect(bad.isError).toBe(true);
    expect(existsSync(join(files.dir, "results.jsonl"))).toBe(false);

    expect(json(await submit({}))).toEqual({ ok: true });
    const line = JSON.parse(readFileSync(join(files.dir, "results.jsonl"), "utf8").trim());
    expect(line).toMatchObject({ screen: "pick.html", choices: ["a"], followedRecommendation: true, head: "abc123", via: VIA_MCP, session: "mcp-test", timestamp: 1_700_000_000_000 });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("pick.html");
    expect((await submit({})).isError).toBe(true);
  });

  it("two Sends at once (a double click) write one pick line", async () => {
    const slowHead = () => new Promise<string>((resolve) => setTimeout(() => resolve("abc123"), 30));
    const { client, files } = await connect(tempDir(), true, "mcp-test", undefined, slowHead);
    await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } });
    const submit = () => client.callTool({ name: "submit_card", arguments: { file: "pick.html", card: cardHash(CARD), result: RESULT } }) as Promise<Text>;
    const [one, two] = await Promise.all([submit(), submit()]);
    expect([one.isError ?? false, two.isError ?? false].sort()).toEqual([false, true]);
    expect(readFileSync(join(files.dir, "results.jsonl"), "utf8").trim().split("\n")).toHaveLength(1);
  });

  it("a card's draft is kept for a rebuilt card until it is answered", async () => {
    const { client } = await connect(tempDir());
    await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } });
    const card = cardHash(CARD);
    const save = (args: Record<string, unknown>) => client.callTool({ name: "save_draft", arguments: { file: "pick.html", card, ...args } }) as Promise<Text>;
    const status = async () => json(await client.callTool({ name: "card_status", arguments: { file: "pick.html", card } }));
    const draft = { state: { ...RESULT, choices: ["b"] }, note: "B, but ask" };

    expect(await status()).toEqual({ answered: null, inVc: false });
    expect((await save({ draft, file: "other.html" })).isError).toBe(true);
    expect((await save({ draft: { state: { big: "x".repeat(500_001) }, note: "" } })).isError).toBe(true);
    expect(json(await save({ draft }))).toEqual({ saved: true });
    expect(await status()).toEqual({ answered: null, inVc: false, draft });
    expect(json(await save({ draft: { ...draft, note: "B" } }))).toEqual({ saved: true });
    expect((await status()).draft.note).toBe("B");

    // Sent: the draft goes, and a late save from the card is turned down.
    await client.callTool({ name: "submit_card", arguments: { file: "pick.html", card, result: RESULT } });
    expect(await status()).toEqual({ answered: "here", inVc: false });
    expect((await save({ draft })).isError).toBe(true);
  });

  it("a name is never reused", async () => {
    const { client } = await connect(tempDir());
    await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } });
    const again = (await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } })) as Text;
    expect(again.isError).toBe(true);
    expect(again.content[0]!.text).toContain("pick-v2.html");
  });

  it("no call waits for Send: show_card has no wait, and a leftover wait: true still returns at once", async () => {
    const { client } = await connect(tempDir());
    const show = (await client.listTools()).tools.find((t) => t.name === "show_card")!;
    expect(Object.keys(show.inputSchema.properties ?? {}).sort()).toEqual(["file", "html"]);
    expect(show.description).not.toContain("wait");
    // Claude desktop gives a card its html only after the call returns; a held call left it empty.
    expect(json(await client.callTool({ name: "show_card", arguments: { file: "wait.html", html: CARD, wait: true } }))).toMatchObject({ status: "shown", file: "wait.html" });
    expect(json(await client.callTool({ name: "submit_card", arguments: { file: "wait.html", card: cardHash(CARD), result: RESULT } }))).toEqual({ ok: true });
  });

  it("records: a record saved in one run is read in another run of the same repository", async () => {
    const root = tempDir();
    const one = await connect(root, true, "mcp-one");
    expect(json(await one.client.callTool({ name: "save_skill_record", arguments: { skill: "debug", slug: "cart-total", markdown: "# Debug\n\n- h2 ruled out" } }))).toEqual({ status: "saved", file: "debug-cart-total.md" });
    const two = await connect(root, true, "mcp-two");
    expect(json(await two.client.callTool({ name: "read_skill_record", arguments: { skill: "debug", slug: "cart-total" } }))).toMatchObject({ found: true, file: "debug-cart-total.md", head: "abc123", markdown: "# Debug\n\n- h2 ruled out\n" });
    expect(json(await two.client.callTool({ name: "read_skill_record", arguments: { skill: "debug", slug: "other" } }))).toEqual({ found: false, skill: "debug", slug: "other" });
    expect((await two.client.callTool({ name: "read_skill_record", arguments: { skill: "Debug", slug: "x" } })).isError).toBe(true);
  });

  it("readRepoRecord takes the newest record across runs", async () => {
    const root = tempDir();
    const a = new SessionFiles(root, "a");
    const b = new SessionFiles(root, "b");
    const { saveSkillRecord } = await import("../../../src/server/decisions/skill-records.js");
    saveSkillRecord(b, { skill: "triage", slug: "42", markdown: "new" }, null, 2_000);
    saveSkillRecord(a, { skill: "triage", slug: "42", markdown: "old" }, null, 1_000);
    expect(readRepoRecord(root, "triage", "42")).toMatchObject({ found: true, markdown: "new\n" });
  });
});

/** A stand-in for the running vc's inbox: each card waits there until the test answers or vc refuses it. */
function fakeVc() {
  const held: { path: string; signal: AbortSignal; answer: (out: Awaited<ReturnType<InboxFn>>) => void }[] = [];
  const inbox: InboxFn = (path, signal) => new Promise((answer) => held.push({ path, signal, answer }));
  return { inbox, held };
}

describe("vc mcp with vc's inbox (E2.4)", () => {
  const status = async (client: Client, file: string) => json(await client.callTool({ name: "card_status", arguments: { file, card: cardHash(CARD) } }));
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("a card goes to vc's inbox too; answered there, the card learns it once and logs nothing itself", async () => {
    const vc = fakeVc();
    const { client, files } = await connect(tempDir(), true, "mcp-vc", vc.inbox);
    await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } });
    expect(vc.held.map((h) => h.path)).toEqual([join(files.content, "pick.html")]);
    expect(await status(client, "pick.html")).toEqual({ answered: null, inVc: true });

    vc.held[0]!.answer({ status: "sent", file: "pick.html", result: RESULT });
    await settle();
    // The first card to ask posts it to the chat; a later one gets it too, to offer Post to chat.
    const log = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(await status(client, "pick.html")).toEqual({ answered: "vc", inVc: false, deliver: true, result: RESULT });
      expect(await status(client, "pick.html")).toEqual({ answered: "vc", inVc: false, result: RESULT });
      expect(log.mock.calls.map((c) => String(c[0]))).toEqual([
        "vc mcp: pick.html was answered in vc; handed to the card that asked, to post to the chat\n",
        "vc mcp: pick.html was answered in vc; a card asked again after it was handed out\n",
      ]);
    } finally {
      log.mockRestore();
    }
    const late = (await client.callTool({ name: "submit_card", arguments: { file: "pick.html", card: cardHash(CARD), result: RESULT } })) as Text;
    expect(late.isError).toBe(true);
    expect(late.content[0]!.text).toContain("answered in vc");
    // vc logged the pick in its own session; this run's folder has none.
    expect(existsSync(join(files.dir, "results.jsonl"))).toBe(false);
  });

  it("answered in the host first: the copy in vc is withdrawn", async () => {
    const vc = fakeVc();
    const { client } = await connect(tempDir(), true, "mcp-vc", vc.inbox);
    await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } });
    expect(vc.held[0]!.signal.aborted).toBe(false);
    expect(json(await client.callTool({ name: "submit_card", arguments: { file: "pick.html", card: cardHash(CARD), result: RESULT } }))).toEqual({ ok: true });
    expect(vc.held[0]!.signal.aborted).toBe(true);
    // vc answers the withdrawn copy as cancelled: the card stays answered here.
    vc.held[0]!.answer({ status: "cancelled", file: "pick.html" });
    await settle();
    expect(await status(client, "pick.html")).toEqual({ answered: "here", inVc: false });
  });

  it("no vc running (or vc refuses the card): the card stops asking", async () => {
    const vc = fakeVc();
    const { client } = await connect(tempDir(), true, "mcp-vc", vc.inbox);
    await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } });
    vc.held[0]!.answer(null);
    await settle();
    expect(await status(client, "pick.html")).toEqual({ answered: null, inVc: false });
  });

  it("without an inbox, card_status says vc holds no copy", async () => {
    const { client } = await connect(tempDir());
    await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } });
    expect(await status(client, "pick.html")).toEqual({ answered: null, inVc: false });
    expect(((await client.callTool({ name: "card_status", arguments: { file: "other.html", card: "x" } })) as Text).isError).toBe(true);
  });
});

describe("card document", () => {
  it("wraps the runtime so it does not start itself, and inlines everything", () => {
    const html = cardDocument({ frameCss: ".a{}", viewCss: ".b{}", runtimeJs: "var vcRuntime={install(){}};</script>", viewJs: "start()" });
    expect(html).toContain('<main id="vc-screen"></main>');
    expect(html).toContain("<\\/script>");
    expect(html.indexOf("__vcRuntime")).toBeLessThan(html.indexOf("start()"));
    // The stand-in's parent is itself, so the runtime's guard (window.parent !== window) is false.
    const page = { parent: null as unknown };
    page.parent = {}; // a page in a frame: its parent is another window
    const run = new Function("window", `${runtimeWithoutAutostart("var vcRuntime = { started: window.parent !== window };")}; return window.__vcRuntime;`);
    expect(run(page)).toEqual({ started: false });
  });

  it("allows only its own two scripts, by the hash of their text as inlined", async () => {
    const { createHash } = await import("node:crypto");
    const html = cardDocument({ frameCss: "", viewCss: "", runtimeJs: "var vcRuntime={};</script>", viewJs: "start()" });
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1];
    expect(csp).toMatch(/^default-src 'none'; script-src 'sha256-[^']+' 'sha256-[^']+'; style-src 'unsafe-inline';/);
    expect(csp).not.toContain("unsafe-eval");
    // The meta comes before any script, and each hash is of the script's text after the </script escape.
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<script>"));
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    expect(scripts).toHaveLength(2);
    for (const s of scripts) expect(csp).toContain(`'sha256-${createHash("sha256").update(s).digest("base64")}'`);
    expect(csp!.match(/'sha256-/g)).toHaveLength(2);
  });

  it("host style variables map only onto tokens frame.css declares", () => {
    const frame = readFileSync(join(import.meta.dirname, "..", "..", "..", "src", "runtime", "frame.css"), "utf8");
    for (const token of Object.values(HOST_TOKENS)) expect(frame).toContain(`${token}:`);
  });

  it("the screen runtime uses window only in its auto-start guard", () => {
    // runtimeWithoutAutostart shadows `window`; any other use in the runtime's sources would break in a card.
    const dir = join(import.meta.dirname, "..", "..", "..", "src", "runtime");
    const bundled = readdirSync(dir).filter((f) => f.endsWith(".ts") && f !== "live.ts" && f !== "live-element.ts" && f !== "mcp-app.ts");
    const uses = bundled.flatMap((f) =>
      readFileSync(join(dir, f), "utf8")
        .split("\n")
        .filter((l) => /\bwindow\b/.test(l.replace(/\/\/.*$/, "")))
        .map((l) => `${f}: ${l.trim()}`),
    );
    expect(uses).toEqual([
      'index.ts: if (typeof window !== "undefined" && window.parent !== window) {',
      'index.ts: const start = () => install(document, (m) => window.parent.postMessage(m, "*"));',
    ]);
  });
});
