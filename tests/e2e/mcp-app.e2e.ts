import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import type { FrameLocator, Page } from "playwright-core";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { cardDocument, readCardParts, MCP_APP_MIME } from "../../src/server/mcp/card-document.js";
import { createMcpServer, UI_EXTENSION, VIA_MCP } from "../../src/server/mcp/mcp-server.js";
import { SessionFiles } from "../../src/server/session/session-files.js";
import { tempDir } from "../server/helpers.js";
import { HYPOTHESES } from "./debug-screens.js";
import { browser, canRun, closeBrowser, ROOT } from "./harness.js";

// `vc mcp` in a host: the real server and card resource, a minimal MCP Apps host page in headless
// Chrome (the double-frame proxy of a web host left out: the card frame is sandboxed with
// allow-scripts allow-same-origin, as the reference host's inner frame is). The host forwards the
// View's tools/call to the server and records its ui/message, as a chat would.
// VC_SHOTS_DIR=<dir> saves a screenshot of the card.

const HOST = "http://vc-host.test";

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
    if (m.method === "ui/initialize") reply(m.id, { protocolVersion: "2026-01-26", hostInfo: { name: "test-host", version: "0" }, hostCapabilities: { serverTools: {} }, hostContext: { theme: "light", displayMode: "inline", containerDimensions: { maxHeight: 6000 } } });
    else if (m.method === "ui/notifications/initialized") frame.contentWindow.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-input", params: { arguments: args } }, "*");
    else if (m.method === "ui/notifications/size-changed") frame.style.height = m.params.height + "px";
    else if (m.method === "tools/call") reply(m.id, await window.vcCallTool(m.params));
    else if (m.method === "ui/message") { await window.vcChat(m.params); reply(m.id, {}); }
  });
  window.showCard = (html, toolArgs) => { args = toolArgs; frame.srcdoc = html; };
</script></body></html>`;

let page: Page | null = null;
let client: Client | null = null;
afterEach(async () => {
  await page?.close();
  await client?.close();
  page = null;
  client = null;
});
afterAll(closeBrowser);

async function host() {
  const files = new SessionFiles(tempDir("vc-e2e-mcp-"), "mcp-e2e");
  const server = createMcpServer({ files, cardHtml: () => cardDocument(readCardParts(join(ROOT, "dist", "runtime"))) });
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
  const resource = (await c.readResource({ uri: "ui://vc/card" })).contents[0] as { text: string };
  const show = async (args: Record<string, unknown>) => {
    await page!.evaluate(([html, a]) => (globalThis as unknown as { showCard: (h: string, a: unknown) => void }).showCard(html as string, a), [resource.text, args] as const);
    return page!.frameLocator("#card");
  };
  return { files, client: c, chat, errors, show, page };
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
  it("wait false: the hypotheses card answers in the chat, and the pick is logged in the vc folder", async () => {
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
    expect(h.chat[0]).toMatch(/^My answer to the card debug-cart-total-hypotheses\.html:\n```json\n/);
    const sent = JSON.parse(h.chat[0]!.slice(h.chat[0]!.indexOf("{"), h.chat[0]!.lastIndexOf("}") + 1));
    expect(sent).toMatchObject({ ...expected, message: "Probe h1 first" });
    await expect.poll(() => f.locator(".vcx-status").innerText()).toBe("Sent to Claude.");

    const line = JSON.parse(readFileSync(join(h.files.dir, "results.jsonl"), "utf8").trim());
    expect(line).toMatchObject({ screen: "debug-cart-total-hypotheses.html", ...expected, followedRecommendation: false, via: VIA_MCP });
    expect(readFileSync(join(h.files.dir, "decisions.md"), "utf8")).toContain("debug-cart-total-hypotheses.html");
    expect(h.errors).toEqual([]);
  });

  it("wait true: Send answers the waiting call and nothing goes to the chat; Draw does not swallow Send", async () => {
    const h = await host();
    const args = { file: "probe.html", html: `<div id="target" style="width:200px;height:80px;background:#f33"></div>${HYPOTHESES}`, wait: true };
    const call = h.client.callTool({ name: "show_card", arguments: args });
    const f = await h.show(args);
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

    const out = JSON.parse(((await call) as { content: { text: string }[] }).content[0]!.text);
    expect(out).toMatchObject({ status: "sent", file: "probe.html", result: { choices: ["h1-probe"], drawings: [expect.objectContaining({ note: "calmer red", elements: ["#target"] })] } });
    await expect.poll(() => f.locator(".vcx-status").innerText()).toBe("Sent to Claude.");
    expect(h.chat).toEqual([]);
    expect(h.errors).toEqual([]);
  });
});
