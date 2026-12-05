import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import type { FrameLocator, Page } from "playwright-core";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { cardDocument, readCardParts, MCP_APP_MIME } from "../../src/server/mcp/card-document.js";
import { runShow } from "../../src/server/cli/show.js";
import { createMcpServer, UI_EXTENSION, VIA_MCP, type InboxFn } from "../../src/server/mcp/mcp-server.js";
import { SessionFiles } from "../../src/server/session/session-files.js";
import { cardHash } from "../../src/shared/card-hash.js";
import { tempDir } from "../server/helpers.js";
import { HYPOTHESES } from "./debug-screens.js";
import { browser, canRun, closeBrowser, frame, openApp, ROOT, type App } from "./harness.js";

// `vc mcp` in a host: the real server and card resource, a minimal MCP Apps host page in headless
// Chrome (the double-frame proxy of a web host left out: the card frame is sandboxed with
// allow-scripts allow-same-origin, as the reference host's inner frame is). The host forwards the
// View's tools/call to the server and records its ui/message, as a chat would.
// VC_SHOTS_DIR=<dir> saves a screenshot of the card.

const HOST = "http://vc-host.test";
/** The frame's window inside `evaluate` (the e2e config has no DOM types). */
type Win = { getComputedStyle(el: unknown): Record<string, string> };

/** The host page: frames the card resource and speaks the View's JSON-RPC (spec 2026-01-26). */
const HOST_PAGE = `<!DOCTYPE html><html><body style="margin:0;background:#eee;font:14px system-ui">
<div style="padding:12px">Host chat</div>
<iframe id="card" sandbox="allow-scripts allow-same-origin allow-forms" style="width:900px;height:400px;border:1px solid #ccc;background:#fff"></iframe>
<script>
  const frame = document.getElementById("card");
  let args = null;
  const reply = (id, result) => frame.contentWindow.postMessage({ jsonrpc: "2.0", id, result }, "*");
  window.addEventListener("message", async (e) => {
    if (e.source !== frame.contentWindow) return;
    const m = e.data;
    if (m.method === "ui/initialize") reply(m.id, { protocolVersion: "2026-01-26", hostInfo: { name: "test-host", version: "0" }, hostCapabilities: { serverTools: {} }, hostContext: { theme: "light", displayMode: "inline", containerDimensions: { maxHeight: 6000 }, ...window.hostContext } });
    else if (m.method === "ui/notifications/initialized") frame.contentWindow.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-input", params: { arguments: args } }, "*");
    else if (m.method === "ui/notifications/size-changed") frame.style.height = m.params.height + "px";
    else if (m.method === "tools/call") {
      if (window.refuseTools) return frame.contentWindow.postMessage({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "IPC not available for MCP tool call" } }, "*");
      reply(m.id, await window.vcCallTool(m.params));
    }
    else if (m.method === "ui/message") {
      if (window.refuseMessages) return frame.contentWindow.postMessage({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "Messages from cards are off" } }, "*");
      await window.vcChat(m.params);
      reply(m.id, {});
    }
  });
  window.refuseMessages = false;
  window.refuseTools = false;
  window.hostContext = {};
  window.showCard = (html, toolArgs, ctx) => { args = toolArgs; window.hostContext = ctx || {}; frame.srcdoc = html; };
  window.setHostContext = (ctx) => frame.contentWindow.postMessage({ jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params: ctx }, "*");
</script></body></html>`;

let page: Page | null = null;
let client: Client | null = null;
let vc: App | null = null;
afterEach(async () => {
  await vc?.close();
  vc = null;
  await page?.close();
  await client?.close();
  page = null;
  client = null;
});
afterAll(closeBrowser);

async function host(inbox?: InboxFn) {
  const files = new SessionFiles(tempDir("vc-e2e-mcp-"), "mcp-e2e");
  const server = createMcpServer({ files, cardHtml: () => cardDocument(readCardParts(join(ROOT, "dist", "runtime"))), ...(inbox ? { inbox } : {}) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "test-host", version: "0" }, { capabilities: { extensions: { [UI_EXTENSION]: { mimeTypes: [MCP_APP_MIME] } } } });
  await client.connect(b);
  const c = client;
  const chat: string[] = [];
  page = await (await browser()).newPage({ viewport: { width: 960, height: 1400 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(`${HOST}/**`, (r) => r.fulfill({ contentType: "text/html", body: HOST_PAGE }));
  await page.exposeFunction("vcCallTool", (p: { name: string; arguments: Record<string, unknown> }) => c.callTool(p));
  await page.exposeFunction("vcChat", (p: { content: { text: string }[] }) => void chat.push(p.content.map((x) => x.text).join("\n")));
  await page.goto(`${HOST}/`);
  // The URI show_card names, as a host reads it.
  const uri = ((await c.listTools()).tools.find((t) => t.name === "show_card")!._meta as { ui: { resourceUri: string } }).ui.resourceUri;
  const resource = (await c.readResource({ uri })).contents[0] as { text: string };
  /** Puts the card in the host's frame with these tool arguments and, optionally, host context. */
  const show = async (args: Record<string, unknown>, ctx: Record<string, unknown> = {}) => {
    await page!.evaluate(([html, a, x]) => (globalThis as unknown as { showCard: (h: string, a: unknown, c: unknown) => void }).showCard(html as string, a, x), [resource.text, args, ctx] as const);
    return page!.frameLocator("#card");
  };
  /** The host's `ui/notifications/host-context-changed`. */
  const setContext = (ctx: Record<string, unknown>) => page!.evaluate((x) => (globalThis as unknown as { setHostContext: (c: unknown) => void }).setHostContext(x), ctx);
  /** Shows a card the way a host does: show_card, then the frame with its arguments. */
  const card = async (args: Record<string, unknown>, ctx?: Record<string, unknown>) => {
    await c.callTool({ name: "show_card", arguments: args });
    return { f: await show(args, ctx) };
  };
  /** Whether the host turns down the card's `ui/message`, as a host may (spec: it MAY ask the user first). */
  const refuseMessages = (on: boolean) => page!.evaluate((x) => void ((globalThis as unknown as { refuseMessages: boolean }).refuseMessages = x), on);
  /** Whether the host refuses the card's own tool calls, as Claude desktop's Code tab does for a project .mcp.json server. */
  const refuseTools = (on: boolean) => page!.evaluate((x) => void ((globalThis as unknown as { refuseTools: boolean }).refuseTools = x), on);
  return { files, client: c, chat, errors, show, setContext, card, page, refuseMessages, refuseTools };
}

/** debug.e2e.ts's clicks on the hypotheses card, and a comment on h3. */
async function answer(f: FrameLocator): Promise<void> {
  await f.locator('[data-choice="h1-probe"]').click();
  await f.locator('[data-choice="h2-ruleout"]').click();
  await f.locator('textarea[name="h2-note"]').fill("e3 is 0, not a string");
  await f.locator('input[name="h3-likelihood"]').fill("2");
  await f.getByRole("button", { name: /Comment/ }).click();
  await f.locator("#h3 .wf-cause").click();
  await f.locator(".vc-comment textarea").fill("Ask the user which cart they saw");
  await f.getByRole("button", { name: /Comment/ }).click();
}

const expected = {
  choices: ["h1-probe", "h2-ruleout"],
  recommended: ["h1-probe"],
  confidence: "high",
  sliders: { "h1-likelihood": 5, "h1-cost": 1, "h3-likelihood": 2 },
  fields: { "h2-note": "e3 is 0, not a string" },
  comments: [{ selector: "#h3 > h3", note: "Ask the user which cart they saw" }],
};

describe.skipIf(!canRun)("end to end: vc mcp cards in an MCP Apps host", () => {
  it("the hypotheses card answers in the chat, and the pick is logged in the vc folder", async () => {
    const h = await host();
    const shown = (await h.client.callTool({ name: "show_card", arguments: { file: "debug-cart-total-hypotheses.html", html: HYPOTHESES } })) as { content: { text: string }[] };
    expect(JSON.parse(shown.content[0]!.text)).toMatchObject({ status: "shown" });
    const f = await h.show({ file: "debug-cart-total-hypotheses.html", html: HYPOTHESES });
    await expect.poll(() => f.locator(".wf-card[id]").count()).toBe(3);
    await answer(f);
    await f.locator(".vcx-note").fill("Probe h1 first");
    await expect.poll(() => f.locator(".vcx-summary").innerText()).toBe("Picked: Probe, Rule out · 6 sliders · 1 comment");
    if (process.env.VC_SHOTS_DIR) await h.page.screenshot({ path: join(process.env.VC_SHOTS_DIR, "mcp-card.png"), fullPage: true });
    await f.getByRole("button", { name: "Send to Claude" }).click();

    await expect.poll(() => h.chat.length).toBe(1);
    // The comment list sits in the page above the bar, not pinned to the frame's top.
    expect(await f.locator(".vc-comments").evaluate((el) => [(globalThis as unknown as Win).getComputedStyle(el).position, el.nextElementSibling?.className])).toEqual(["static", "vcx-bar"]);
    // A card with sliders offers no Accept recommended (vc's rule: choices only).
    expect(await f.getByRole("button", { name: /Accept recommended/ }).isHidden()).toBe(true);
    expect(h.chat[0]).toMatch(/^My answer to the card debug-cart-total-hypotheses\.html:\n```json\n/);
    const sent = JSON.parse(h.chat[0]!.slice(h.chat[0]!.indexOf("{"), h.chat[0]!.lastIndexOf("}") + 1));
    expect(sent).toMatchObject({ ...expected, message: "Probe h1 first" });
    await expect.poll(() => f.locator(".vcx-status").innerText()).toBe("Sent to Claude.");

    const line = JSON.parse(readFileSync(join(h.files.dir, "results.jsonl"), "utf8").trim());
    expect(line).toMatchObject({ screen: "debug-cart-total-hypotheses.html", ...expected, followedRecommendation: false, via: VIA_MCP });
    expect(readFileSync(join(h.files.dir, "decisions.md"), "utf8")).toContain("debug-cart-total-hypotheses.html");
    expect(h.errors).toEqual([]);
  });

  it("Draw does not swallow Send; the drawing comes back with its note and elements", async () => {
    const h = await host();
    const { f } = await h.card({ file: "probe.html", html: `<div id="target" style="width:200px;height:80px;background:#f33"></div>${HYPOTHESES}` });
    await f.locator('[data-choice="h1-probe"]').click();
    // In Draw mode the runtime takes every click on the document; the bar's buttons must still work.
    await f.getByRole("button", { name: /Draw/ }).click();
    const box = (await f.locator("#target").boundingBox())!;
    await h.page.mouse.move(box.x - 5, box.y - 5);
    await h.page.mouse.down();
    await h.page.mouse.move(box.x + box.width + 5, box.y + box.height + 5, { steps: 4 });
    await h.page.mouse.up();
    await f.locator(".vc-box-note textarea").fill("calmer red");
    await f.getByRole("button", { name: "Send to Claude" }).click();

    await expect.poll(() => h.chat.length).toBe(1);
    const sent = JSON.parse(h.chat[0]!.slice(h.chat[0]!.indexOf("{"), h.chat[0]!.lastIndexOf("}") + 1));
    expect(sent).toMatchObject({ choices: ["h1-probe"], drawings: [expect.objectContaining({ note: "calmer red", elements: ["#target"] })] });
    await expect.poll(() => f.locator(".vcx-status").innerText()).toBe("Sent to Claude.");
    expect(h.errors).toEqual([]);
  });

  it("a rebuilt card gets back its unsent picks, comment, drawing and note", async () => {
    const h = await host();
    const args = { file: "rebuilt.html", html: HYPOTHESES };
    const { f } = await h.card(args);
    await expect.poll(() => f.locator(".wf-card[id]").count()).toBe(3);
    await answer(f);
    await f.getByRole("button", { name: /Draw/ }).click();
    const box = (await f.locator("#h2 .options").boundingBox())!;
    await h.page.mouse.move(box.x - 5, box.y - 5);
    await h.page.mouse.down();
    await h.page.mouse.move(box.x + box.width + 5, box.y + box.height + 5, { steps: 4 });
    await h.page.mouse.up();
    await f.locator(".vc-box-note textarea").fill("too many choices");
    await f.getByRole("button", { name: /Draw/ }).click();
    await f.locator(".vcx-note").fill("Probe h1 first");
    // The card saves its draft on the server a moment after the last change.
    const status = async () => JSON.parse(((await h.client.callTool({ name: "card_status", arguments: { file: args.file, card: cardHash(args.html) } })) as { content: { text: string }[] }).content[0]!.text);
    await expect.poll(async () => (await status()).draft?.note).toBe("Probe h1 first");

    // The host rebuilds the frame, as Claude desktop's Code tab does when the chat re-renders.
    const again = await h.show(args);
    await expect.poll(() => again.locator(".vcx-note").inputValue()).toBe("Probe h1 first");
    // A new document that put the draft back, not the old one left as it was.
    expect(await again.locator("body").evaluate(() => Boolean((globalThis as unknown as { __vcMcp?: { restored?: unknown } }).__vcMcp?.restored))).toBe(true);
    await expect.poll(() => again.locator(".vcx-summary").innerText()).toBe("Picked: Probe, Rule out · 6 sliders · 1 comment · 1 drawing");
    await again.getByRole("button", { name: "Send to Claude" }).click();

    await expect.poll(() => h.chat.length).toBe(1);
    const sent = JSON.parse(h.chat[0]!.slice(h.chat[0]!.indexOf("{"), h.chat[0]!.lastIndexOf("}") + 1));
    expect(sent).toMatchObject({ ...expected, message: "Probe h1 first", drawings: [expect.objectContaining({ note: "too many choices", elements: ["#h2 > div:nth-of-type(2)"] })] });
    expect(await status()).toEqual({ answered: "here", inVc: false });
    expect(h.errors).toEqual([]);
  });

  it("a host that refuses the post: the card says why and Post to chat sends it once the host takes it", async () => {
    const h = await host();
    const pick = `<div class="options"><div class="option" data-choice="a"><h3>A</h3></div><div class="option" data-choice="b"><h3>B</h3></div></div>`;
    const { f } = await h.card({ file: "pick.html", html: pick });
    await h.refuseMessages(true);
    await f.locator('[data-choice="a"]').click();
    await f.getByRole("button", { name: "Send to Claude" }).click();
    const post = f.getByRole("button", { name: "Post to chat" });
    await expect.poll(() => post.isVisible()).toBe(true);
    expect(await f.locator(".vcx-status").innerText()).toBe("Saved, but not posted to the chat: Messages from cards are off.");
    // Logged already: Send is gone, so the card cannot be answered twice.
    expect(await f.getByRole("button", { name: "Send to Claude" }).isHidden()).toBe(true);
    expect(readFileSync(join(h.files.dir, "results.jsonl"), "utf8")).toContain('"screen":"pick.html"');
    expect(h.chat).toEqual([]);
    if (process.env.VC_SHOTS_DIR) await h.page.locator("#card").screenshot({ path: join(process.env.VC_SHOTS_DIR, "mcp-card-post-to-chat.png") });

    await h.refuseMessages(false);
    await post.click();
    await expect.poll(() => h.chat.length).toBe(1);
    expect(h.chat[0]).toMatch(/^My answer to the card pick\.html:/);
    await expect.poll(() => f.locator(".vcx-status").innerText()).toBe("Sent to Claude.");
    expect(await post.isHidden()).toBe(true);
    expect(h.errors).toEqual([]);
  });

  it("a host that refuses the card's tool calls: the card says so at once, and Send posts the answer to the chat, unlogged", async () => {
    const h = await host();
    const pick = `<div class="options"><div class="option" data-choice="a"><h3>A</h3></div><div class="option" data-choice="b"><h3>B</h3></div></div>`;
    await h.refuseTools(true);
    const { f } = await h.card({ file: "pick-no-ipc.html", html: pick });
    await expect
      .poll(() => f.locator(".vcx-status").innerText())
      .toBe("This host does not pass the card's calls to vc (IPC not available for MCP tool call). Send still posts your answer to the chat, but vc will not log it.");
    // A note, not an error: nothing has failed, and the answer can still be sent.
    expect(await f.locator(".vcx-status").getAttribute("class")).toBe("vcx-status vcx-info");
    if (process.env.VC_SHOTS_DIR) {
      await h.page.locator("#card").screenshot({ path: join(process.env.VC_SHOTS_DIR, "mcp-card-no-ipc.png") });
      await h.setContext({ theme: "dark" });
      await h.page.locator("#card").screenshot({ path: join(process.env.VC_SHOTS_DIR, "mcp-card-no-ipc-dark.png") });
      await h.setContext({ theme: "light" });
    }
    await f.locator('[data-choice="a"]').click();
    await f.getByRole("button", { name: "Send to Claude" }).click();

    await expect.poll(() => h.chat.length).toBe(1);
    expect(h.chat[0]).toMatch(/^My answer to the card pick-no-ipc\.html:/);
    await expect.poll(() => f.locator(".vcx-status").innerText()).toBe("Sent to Claude. Not logged in vc.");
    expect(await f.getByRole("button", { name: "Send to Claude" }).isHidden()).toBe(true);
    expect(existsSync(join(h.files.dir, "results.jsonl"))).toBe(false);
    expect(h.errors).toEqual([]);
  });

  it("the server's own refusal still says Not sent and keeps Send, without posting to the chat", async () => {
    const h = await host();
    const pick = `<div class="options"><div class="option" data-choice="a"><h3>A</h3></div><div class="option" data-choice="b"><h3>B</h3></div></div>`;
    // Shown in the frame only: this server never saw the card, so submit_card refuses it.
    const f = await h.show({ file: "not-shown.html", html: pick });
    await f.locator('[data-choice="a"]').click();
    await f.getByRole("button", { name: "Send to Claude" }).click();

    await expect.poll(() => f.locator(".vcx-status").innerText()).toBe("Not sent: That card was not shown by this server; nothing was saved.");
    expect(await f.getByRole("button", { name: "Send to Claude" }).isEnabled()).toBe(true);
    expect(h.chat).toEqual([]);
    expect(h.errors).toEqual([]);
  });

  it("Accept recommended sends the recommendation as is, by button or Shift+R", async () => {
    const h = await host();
    const pick = `<div class="recommend"><b>My recommendation: B.</b> Smaller.</div><div class="options"><div class="option" data-choice="a"><h3>A</h3></div><div class="option" data-choice="b"><h3>B <span class="recommended" data-confidence="low">Recommended</span></h3></div></div>`;
    const one = await h.card({ file: "pick.html", html: pick });
    const accept = one.f.getByRole("button", { name: /Accept recommended/ });
    await expect.poll(() => accept.isVisible()).toBe(true);
    expect(await accept.locator("kbd").innerText()).toBe("Shift+R");
    if (process.env.VC_SHOTS_DIR) await h.page.locator("#card").screenshot({ path: join(process.env.VC_SHOTS_DIR, "mcp-card-accept.png") });
    await accept.click();
    await expect.poll(() => h.chat.length).toBe(1);
    expect(JSON.parse(h.chat[0]!.slice(h.chat[0]!.indexOf("{"), h.chat[0]!.lastIndexOf("}") + 1))).toMatchObject({ choices: ["b"], acceptedDefault: true, confidence: "low" });

    const two = await h.card({ file: "pick-v2.html", html: pick.replace("Smaller.", "Still smaller.") });
    await two.f.locator(".recommend").click();
    await h.page.keyboard.press("Shift+R");
    await expect.poll(() => h.chat.length).toBe(2);
    expect(h.chat[1]).toMatch(/^My answer to the card pick-v2\.html:/);
    expect(JSON.parse(h.chat[1]!.slice(h.chat[1]!.indexOf("{"), h.chat[1]!.lastIndexOf("}") + 1))).toMatchObject({ choices: ["b"], acceptedDefault: true });
    expect(h.errors).toEqual([]);
  });

  it("a dark host gets a dark card with its own variables, live; the answer says theme dark", async () => {
    const h = await host();
    const ctx = { theme: "dark", styles: { variables: { "--color-background-primary": "rgb(23, 23, 23)", "--font-sans": "Georgia, serif" } } };
    const { f } = await h.card({ file: "debug-cart-total-hypotheses.html", html: HYPOTHESES }, ctx);
    await expect.poll(() => f.locator(".wf-card[id]").count()).toBe(3);
    const look = () =>
      f.locator("#h1").evaluate((el) => {
        const html = el.ownerDocument.documentElement;
        return { dark: html.classList.contains("vc-theme-dark"), scheme: (globalThis as unknown as Win).getComputedStyle(html).colorScheme, card: (globalThis as unknown as Win).getComputedStyle(el).backgroundColor, text: (globalThis as unknown as Win).getComputedStyle(el).color, font: (globalThis as unknown as Win).getComputedStyle(el).fontFamily };
      });
    // The host's primary background is the card's; vc's dark tokens fill in the text colour.
    await expect.poll(look).toEqual({ dark: true, scheme: "dark", card: "rgb(23, 23, 23)", text: "rgb(245, 245, 247)", font: "Georgia, serif" });
    // The host chose dark, not the user: the footer leaves it out (the answer still says it, below).
    await expect.poll(() => f.locator(".vcx-summary").innerText()).toBe("6 sliders");
    await f.locator('[data-choice="h1-probe"]').click();
    await expect.poll(() => f.locator(".vcx-summary").innerText()).toBe("Picked: Probe · 6 sliders");
    if (process.env.VC_SHOTS_DIR) await h.page.screenshot({ path: join(process.env.VC_SHOTS_DIR, "mcp-card-dark.png"), fullPage: true });

    // The host turns light: the card follows without a reload; the host's variables stay.
    await h.setContext({ theme: "light" });
    await expect.poll(look).toEqual({ dark: false, scheme: "light", card: "rgb(23, 23, 23)", text: "rgb(29, 29, 31)", font: "Georgia, serif" });
    await h.setContext({ theme: "dark" });
    await expect.poll(() => look().then((l) => l.dark)).toBe(true);
    await f.getByRole("button", { name: "Send to Claude" }).click();
    await expect.poll(() => h.chat.length).toBe(1);
    expect(h.chat[0]).toContain('"theme": "dark"');
    expect(h.errors).toEqual([]);
  });

  it("E2.4: with vc running, the card also waits in vc's inbox; the first answer, there or here, counts", async () => {
    vc = await openApp({}, { cliToken: "e2e-token" });
    const app = vc;
    const dir = tempDir("vc-e2e-mcp-inbox-");
    // vcInbox's route, pointed at the harness's vc instead of the run files.
    const inbox: InboxFn = async (path, signal) => {
      const run = { pid: process.pid, port: app.server.ports[0]!, token: "e2e-token", cwd: dir, repo: null, at: 1 };
      const out = await runShow({ file: path, port: null, timeoutSec: null }, { root: dir, repo: null, list: () => [run], signal, log: () => {} });
      return out.stdout.trim() ? JSON.parse(out.stdout) : null;
    };
    const h = await host(inbox);
    const pick = (rec: string) => `<div class="options"><div class="option" data-choice="a"><h3>Plain</h3></div><div class="option" data-choice="b"><h3>Split${rec === "b" ? ' <span class="recommended">Recommended</span>' : ""}</h3></div></div>`;

    // Answered in vc: the card in the host says so, and the answer reaches the host's chat once.
    const one = await h.card({ file: "pick.html", html: pick("b") });
    await expect.poll(() => app.page.locator(".pane-file").first().textContent()).toBe("pick.html");
    await one.f.locator('[data-choice="b"]').waitFor();
    await frame(app.page).getByText("Plain").click();
    await app.page.getByRole("button", { name: /^Send to Claude/ }).click();
    await expect.poll(() => one.f.locator(".vcx-status").innerText(), { timeout: 15_000 }).toBe("Answered in vc. If the answer isn't in the chat, post it from here.");
    await expect.poll(() => h.chat.length).toBe(1);
    expect(h.chat[0]).toMatch(/^My answer to the card pick\.html:/);
    expect(JSON.parse(h.chat[0]!.slice(h.chat[0]!.indexOf("{"), h.chat[0]!.lastIndexOf("}") + 1))).toMatchObject({ choices: ["a"] });
    expect(await one.f.getByRole("button", { name: "Send to Claude" }).isHidden()).toBe(true);
    // A host may accept the post and drop it (Claude desktop's Code tab), so Post to chat stays.
    const post = one.f.getByRole("button", { name: "Post to chat" });
    expect(await post.isVisible()).toBe(true);
    if (process.env.VC_SHOTS_DIR) await h.page.locator("#card").screenshot({ path: join(process.env.VC_SHOTS_DIR, "mcp-card-answered-in-vc.png") });
    // vc logged it, as a `vc show` pick in its own session.
    expect(readFileSync(join(app.files.dir, "results.jsonl"), "utf8")).toContain('"screen":"pick.html"');
    await post.click();
    await expect.poll(() => h.chat.length).toBe(2);
    expect(h.chat[1]).toBe(h.chat[0]);
    await expect.poll(() => one.f.locator(".vcx-status").innerText()).toBe("Answered in vc; posted to the chat.");
    expect(await post.isHidden()).toBe(true);

    // Answered here first: vc's copy is withdrawn from its inbox.
    const two = await h.card({ file: "pick-v2.html", html: pick("a") });
    await expect.poll(() => app.hub.screens.openScreens().map((c) => c.file)).toEqual(["pick-v2.html"]);
    await two.f.locator('[data-choice="b"]').click();
    await two.f.getByRole("button", { name: "Send to Claude" }).click();
    await expect.poll(() => h.chat.length).toBe(3);
    expect(h.chat[2]).toMatch(/^My answer to the card pick-v2\.html:/);
    await expect.poll(() => app.hub.screens.openScreens().length).toBe(0);
    expect(h.errors).toEqual([]);
  });
});
