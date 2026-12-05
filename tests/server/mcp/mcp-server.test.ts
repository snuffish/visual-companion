import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import { cardDocument, CARD_URI, MCP_APP_MIME, runtimeWithoutAutostart } from "../../../src/server/mcp/card-document.js";
import { createMcpServer, readRepoRecord, UI_EXTENSION, VIA_MCP } from "../../../src/server/mcp/mcp-server.js";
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
async function connect(root: string, apps = true, id = "mcp-test") {
  const files = new SessionFiles(root, id);
  files.session = id;
  const server = createMcpServer({ files, cardHtml: () => "<!DOCTYPE html><p>card</p>", head: async () => "abc123", now: () => 1_700_000_000_000 });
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
    expect(show._meta).toEqual({ ui: { resourceUri: CARD_URI, visibility: ["model", "app"] } });
    expect(tools.find((t) => t.name === "submit_card")!._meta).toEqual({ ui: { resourceUri: CARD_URI, visibility: ["app"] } });
    expect(tools.map((t) => t.name).sort()).toEqual(["read_skill_record", "save_skill_record", "show_card", "submit_card"]);
    const res = (await client.readResource({ uri: CARD_URI })).contents[0] as { mimeType: string; text: string };
    expect(res.mimeType).toBe(MCP_APP_MIME);
    expect(res.text).toBe("<!DOCTYPE html><p>card</p>");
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

    expect(json(await submit({}))).toEqual({ ok: true, answered: false });
    const line = JSON.parse(readFileSync(join(files.dir, "results.jsonl"), "utf8").trim());
    expect(line).toMatchObject({ screen: "pick.html", choices: ["a"], followedRecommendation: true, head: "abc123", via: VIA_MCP, session: "mcp-test", timestamp: 1_700_000_000_000 });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("pick.html");
    expect((await submit({})).isError).toBe(true);
  });

  it("a name is never reused", async () => {
    const { client } = await connect(tempDir());
    await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } });
    const again = (await client.callTool({ name: "show_card", arguments: { file: "pick.html", html: CARD } })) as Text;
    expect(again.isError).toBe(true);
    expect(again.content[0]!.text).toContain("pick-v2.html");
  });

  it("wait true: the call returns the result once the card is sent, and the View learns it was answered", async () => {
    const { client } = await connect(tempDir());
    const call = client.callTool({ name: "show_card", arguments: { file: "wait.html", html: CARD, wait: true } });
    // The submit can only find the card once show_card has registered it.
    let answered: unknown;
    for (let i = 0; i < 50 && answered === undefined; i++) {
      const r = (await client.callTool({ name: "submit_card", arguments: { file: "wait.html", card: cardHash(CARD), result: RESULT } })) as Text;
      if (!r.isError) answered = json(r).answered;
      else await new Promise((res) => setTimeout(res, 10));
    }
    expect(answered).toBe(true);
    expect(json(await call)).toEqual({ status: "sent", file: "wait.html", result: expect.objectContaining({ choices: ["a"], message: "" }) });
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
