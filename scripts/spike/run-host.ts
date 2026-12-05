// E2 spike, S2–S4: drives the MCP Apps reference host (basic-host) headless, here.
//
//   npm run build && npx tsx scripts/spike/build.ts && scripts/spike/setup-host.sh
//   npx tsx scripts/spike/run-host.ts [--timeout-check]
//
// 1. hypotheses: the /vc:debug hypotheses card through show_card (wait: true) in the host, and the same
//    clicks in vc's own pane (tests/e2e harness); the two results must match field by field.
// 2. probe: ranks, scores, a comment, a drawn box and a token through show_card (wait: false); the
//    answer reaches the chat with ui/message; compared with vc's pane, drawings' crops aside.
// 3. a2ui: the same card as A2UI messages (show_surface_card); its Button reaches the chat.
// --timeout-check: a waiting show_card left alone for 65 s (the host's client gives up at 60 s).
// Screenshots go to scripts/spike/out/. Exit code 1 on a mismatch.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gzipSync } from "node:zlib";
import type { FrameLocator, Page } from "playwright-core";
import { HYPOTHESES } from "../../tests/e2e/debug-screens.js";
import { browser, closeBrowser, frame, openApp } from "../../tests/e2e/harness.js";
import { HYPOTHESES_A2UI } from "./hypotheses-a2ui.js";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const HERE = import.meta.dirname;
const OUT = join(HERE, "out");
mkdirSync(OUT, { recursive: true });
const MCP_PORT = 3001;
const HOST = "http://localhost:8080";

const PROBE = `<style data-tokens>:root{ --accent: #2b6cb0; /* color */ }</style>
<h2>Feature probe</h2>
<div class="section"><div class="label">Order</div><ol data-rank="order"><li data-item="a">Alpha</li><li data-item="b">Bravo</li><li data-item="c">Charlie</li></ol></div>
<div class="options section" data-criteria="Effort, Fit"><div class="option" data-choice="x"><h3>Plain</h3></div><div class="option" data-choice="y"><h3>Split</h3></div></div>
<div id="target" style="width:220px;height:90px;background:rgb(255,0,0);margin:0 0 1rem"></div>
<label class="section">Why<textarea name="why" rows="1"></textarea></label>`;

const children: ChildProcess[] = [];
function start(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}): void {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const tag = `[${args[args.length - 1]?.split("/").pop()}]`;
  p.stdout!.on("data", (d) => process.env.SPIKE_VERBOSE && process.stderr.write(`${tag} ${d}`));
  p.stderr!.on("data", (d) => process.env.SPIKE_VERBOSE && process.stderr.write(`${tag} ${d}`));
  children.push(p);
}
async function up(url: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(url, { method: "GET" });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error(`${url} did not come up`);
}

const failures: string[] = [];
const errors: string[] = [];
function check(name: string, ok: boolean, detail?: unknown): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail !== undefined ? `\n     ${JSON.stringify(detail)}` : ""}`);
  if (!ok) failures.push(name);
}

/** 0. stdio, as Claude desktop and VS Code start the server: the tool's _meta, the resource, a call. */
async function stdio(): Promise<void> {
  const client = new Client({ name: "spike-check", version: "0" }, { capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } } });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", join(HERE, "vc-mcp-app.ts")], cwd: HERE, stderr: "ignore" }));
  const tools = (await client.listTools()).tools;
  const show = tools.find((t) => t.name === "show_card");
  const ui = (show?._meta as { ui?: { resourceUri?: string } } | undefined)?.ui;
  check("stdio: show_card names ui://vc/card in _meta.ui.resourceUri", ui?.resourceUri === "ui://vc/card", show?._meta);
  const submit = tools.find((t) => t.name === "submit_card");
  check("stdio: submit_card is app-only", isDeepStrictEqual((submit?._meta as { ui?: { visibility?: string[] } })?.ui?.visibility, ["app"]), submit?._meta);
  const res = (await client.readResource({ uri: "ui://vc/card" })).contents[0] as { mimeType?: string; text?: string };
  check("stdio: the resource is text/html;profile=mcp-app", res.mimeType === "text/html;profile=mcp-app", res.mimeType);
  console.log(`  -   card resource: ${res.text?.length} chars (${Math.round(gz(res.text ?? ""))} kB gzip)`);
  const surf = (await client.readResource({ uri: "ui://vc/a2ui-card" })).contents[0] as { text?: string };
  console.log(`  -   a2ui resource: ${surf.text?.length} chars (${Math.round(gz(surf.text ?? ""))} kB gzip)`);
  const r = (await client.callTool({ name: "show_card", arguments: { html: "<p>hi</p>", wait: false } })) as { content: { text: string }[] };
  check("stdio: show_card (wait: false) answers", JSON.parse(r.content[0]!.text).status === "shown", r);
  const bad = (await client.callTool({ name: "submit_card", arguments: { card: "x", result: { choices: "nope" } } })) as { isError?: boolean };
  check("stdio: submit_card rejects a malformed result (vc's checkScreenResult)", bad.isError === true, bad);
  await client.close();
}
const gz = (s: string) => gzipSync(s).length / 1024;

/** The host page: picks show_card or show_surface_card, fills its input and calls it. */
async function callTool(page: Page, tool: string, input: unknown): Promise<FrameLocator> {
  await page.goto(`${HOST}/index.html?theme=hide`);
  const select = page.locator("form select").nth(1);
  await page.waitForFunction(() => document.querySelectorAll("form select")[1]?.querySelectorAll("option").length);
  await select.selectOption(tool);
  await page.locator("form textarea").fill(JSON.stringify(input));
  await page.getByRole("button", { name: "Call Tool" }).click();
  return page.frameLocator("iframe").last().frameLocator("iframe");
}
/** A host panel's full text (Tool Result, Messages): expand it, read its <pre>. */
async function panel(page: Page, label: string): Promise<string> {
  const head = page.locator('span[class*="collapsibleLabel"]', { hasText: label }).last();
  await head.waitFor({ timeout: 15_000 });
  await head.click();
  // The panel's own <pre>: the nearest ancestor of the header that holds one.
  return head.locator("xpath=ancestor::*[.//pre][1]//pre").first().innerText();
}
const jsonIn = (s: string) => JSON.parse(s.slice(s.indexOf("```json") + 7, s.lastIndexOf("```")));

/** The clicks debug.e2e.ts makes on the hypotheses card, plus a comment on h3. */
async function hypothesesClicks(f: FrameLocator, comment: () => Promise<void>): Promise<void> {
  await f.locator('[data-choice="h1-probe"]').click();
  await f.locator('[data-choice="h2-ruleout"]').click();
  await f.locator('textarea[name="h2-note"]').fill("e3 is 0, not a string");
  await f.locator('input[name="h3-likelihood"]').fill("2");
  await comment();
  await f.locator("#h3 .wf-cause").click();
  await f.locator(".vc-comment textarea").fill("Ask the user which cart they saw");
  await comment();
}

async function probeClicks(page: Page, f: FrameLocator, draw: () => Promise<void>): Promise<void> {
  await f.locator('[data-rank="order"] > [data-item="c"]').focus();
  await f.locator('[data-rank="order"] > [data-item="c"]').press("Alt+ArrowUp");
  await f.locator('[data-choice="y"] .vc-score[data-vc-score="4"]').first().click();
  await f.locator('[data-choice="y"]').click({ position: { x: 10, y: 10 } });
  await f.locator('textarea[name="why"]').fill("fewer moving parts");
  await draw();
  const box = (await f.locator("#target").boundingBox())!;
  await page.mouse.move(box.x - 8, box.y - 8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 8, box.y + box.height + 8, { steps: 5 });
  await page.mouse.up();
  await f.locator(".vc-box-note textarea").fill("calmer red");
  await draw();
}

/** What vc's pane returns for a screen, after `act` on it: the reference for the host's result. */
async function inVc(file: string, html: string, act: (page: Page, f: FrameLocator) => Promise<void>, shot: string, tokens?: [string, string]): Promise<Record<string, unknown>> {
  const app = await openApp();
  try {
    const outcome = app.hub.screens.show(file, html);
    const f = frame(app.page);
    await f.locator("#vc-screen").waitFor();
    await act(app.page, f);
    if (tokens) await app.page.locator("iframe").first().evaluate((el, [n, v]) => (el as HTMLIFrameElement).contentWindow!.postMessage({ vc: "parent", type: "set-token", name: n, value: v }, "*"), tokens);
    await app.page.screenshot({ path: join(OUT, shot) });
    await app.page.getByRole("button", { name: "Send to Claude" }).click();
    const o = await outcome;
    if (o.status !== "sent") throw new Error(`vc screen ${o.status}`);
    return o.result as unknown as Record<string, unknown>;
  } finally {
    await app.close();
  }
}

/** Compares two results key by key; `skip` names keys whose difference is expected (and reported). */
function compare(name: string, host: Record<string, unknown>, vc: Record<string, unknown>, skip: string[] = []): void {
  const keys = [...new Set([...Object.keys(host), ...Object.keys(vc)])].sort();
  for (const k of keys) {
    if (skip.includes(k)) {
      console.log(`  -   ${name}.${k}: expected to differ\n      host ${JSON.stringify(host[k])}\n      vc   ${JSON.stringify(vc[k])}`);
      continue;
    }
    check(`${name}.${k} matches vc's pane`, isDeepStrictEqual(host[k], vc[k]), { host: host[k], vc: vc[k] });
  }
}

async function main(): Promise<void> {
  const timeoutCheck = process.argv.includes("--timeout-check");
  const only = process.argv.includes("--a2ui-only");
  await stdio();
  start(process.execPath, ["--import", "tsx", join(HERE, "vc-mcp-app.ts"), "--http", String(MCP_PORT)], HERE);
  start(process.execPath, ["--import", "tsx", "serve.ts"], join(HERE, "_host", "basic-host"), { SERVERS: JSON.stringify([`http://localhost:${MCP_PORT}/mcp`]), HOST_PORT: "8080", SANDBOX_PORT: "8081" });
  await up(`http://127.0.0.1:${MCP_PORT}/mcp`);
  await up(`${HOST}/index.html`);

  const b = await browser();
  const page = await b.newPage({ viewport: { width: 1100, height: 1500 } });
  page.on("pageerror", (e) => errors.push(e.message));
  // The host page asks for /favicon.ico, which basic-host does not serve: not the card's error.
  page.on("console", (m) => m.type() === "error" && !/favicon/.test(m.location().url) && errors.push(`${m.text()} ${m.location().url}`));

  // ---- 1. The hypotheses card, wait: true -------------------------------------------------------
  if (!only) {
  const f = await callTool(page, "show_card", { html: HYPOTHESES, title: "debug-cart-total-hypotheses.html" });
  await f.locator(".wf-card[id]").nth(2).waitFor({ timeout: 20_000 });
  check("hypotheses: three cards render in the host's sandbox", (await f.locator(".wf-card[id]").count()) === 3);
  const host = page.locator("iframe").last();
  const comment = () => f.locator("#vcx-comment").click();
  await hypothesesClicks(f, comment);
  const opts = (await f.locator("#h1 .options").boundingBox())!;
  check("hypotheses: the verdict row stays on one line", opts.height < 120, opts.height);
  await host.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(OUT, "s2-host-hypotheses.png"), fullPage: true });
  await f.locator("#vcx-send").click();
  const toolResult = JSON.parse(await panel(page, "Tool Result")) as { content: { text: string }[] };
  const sent = JSON.parse(toolResult.content[0]!.text) as { status: string; result: Record<string, unknown> };
  check("hypotheses: show_card returns status sent", sent.status === "sent", sent);
  const hostCtx = await f.locator("body").evaluate(() => window.__vcx?.hostContext);
  writeFileSync(join(OUT, "host-context.json"), JSON.stringify(hostCtx, null, 2));
  const vc1 = await inVc("debug-cart-total-hypotheses.html", HYPOTHESES, async (p, vf) => hypothesesClicks(vf, () => p.getByRole("button", { name: /Comment/ }).click()), "s2-vc-hypotheses.png");
  writeFileSync(join(OUT, "s2-results.json"), JSON.stringify({ host: sent.result, vc: vc1 }, null, 2));
  compare("hypotheses", sent.result, vc1);

  // ---- 2. The feature probe, wait: false: the answer goes to the chat -----------------------------
  const g = await callTool(page, "show_card", { html: PROBE, title: "probe.html", wait: false });
  await g.locator("#target").waitFor({ timeout: 20_000 });
  check("probe: show_card with wait: false returns at once", (await panel(page, "Tool Result")).includes('\\"status\\":\\"shown\\"'));
  await probeClicks(page, g, () => g.locator("#vcx-draw").click());
  // vc's pane sets tokens from its view bar; the host has none, so the spike sets one as the pane would.
  await g.locator("body").evaluate(() => window.__vcx!.runtime!.handle({ vc: "parent", type: "set-token", name: "--accent", value: "#c00000" }));
  await page.screenshot({ path: join(OUT, "s3-host-probe.png"), fullPage: true });
  await g.locator("#vcx-send").click();
  const msg = await panel(page, "Messages");
  const probeHost = jsonIn(msg) as Record<string, unknown>;
  check("probe: Send reaches the chat as ui/message", msg.startsWith("[user] Answer to the card"), msg.slice(0, 80));
  const probeVc = await inVc("probe.html", PROBE, (p, vf) => probeClicks(p, vf, () => p.getByRole("button", { name: /Draw/ }).first().click()), "s3-vc-probe.png", ["--accent", "#c00000"]);
  writeFileSync(join(OUT, "s3-results.json"), JSON.stringify({ host: probeHost, vc: probeVc }, null, 2));
  compare("probe", probeHost, probeVc, ["drawings"]);
  const dh = (probeHost.drawings as Record<string, unknown>[] | undefined)?.[0];
  const dv = (probeVc.drawings as Record<string, unknown>[] | undefined)?.[0];
  check("probe: the drawn box comes back with its note and elements", dh?.note === "calmer red" && isDeepStrictEqual(dh?.elements, dv?.elements), { dh, dv });
  // vc crops the box in show_screen's tool layer (screenToolContent + a headless shot of the screen URL), not in the pane.
  check("probe: neither side has a cropped image at this layer", dh?.image === undefined && dv?.image === undefined, { host: dh?.image, vc: dv?.image });

  }

  // ---- 3. The same card as an A2UI surface -------------------------------------------------------
  const s = await callTool(page, "show_surface_card", { title: "Hypotheses", messages: HYPOTHESES_A2UI });
  await s.getByText("My recommendation:").waitFor({ timeout: 20_000 }).catch(async (e) => {
    await page.screenshot({ path: join(OUT, "fail.png"), fullPage: true });
    console.error("a2ui view log:", await s.locator("body").evaluate(() => JSON.stringify(window.__vcx)).catch((x) => String(x)));
    throw e;
  });
  const chip = (card: number, label: string) => s.locator(".a2ui-card").nth(card - 1).getByText(label, { exact: true });
  await chip(1, "Probe").click();
  await chip(2, "Rule out").click();
  await s.getByRole("textbox", { name: "Note" }).nth(1).fill("e3 is 0, not a string");
  const slider = s.getByRole("slider").nth(4);
  await slider.focus();
  for (let i = 0; i < 4; i++) await slider.press("ArrowRight");
  await page.screenshot({ path: join(OUT, "s4-host-a2ui.png"), fullPage: true });
  await s.getByRole("button", { name: "Send to Claude" }).click();
  await page.waitForTimeout(1000);
  const a2 = await panel(page, "Messages");
  writeFileSync(join(OUT, "s4-message.txt"), a2);
  const ctx = jsonIn(a2) as Record<string, { verdict: string[]; likelihood: number; cost: number; note: string }>;
  check("a2ui: the Button's context reaches the chat", isDeepStrictEqual(ctx.h1?.verdict, ["probe"]) && isDeepStrictEqual(ctx.h2?.verdict, ["ruleout"]) && ctx.h2?.note === "e3 is 0, not a string", ctx);
  check("a2ui: the slider value comes back", ctx.h3?.likelihood === 5, ctx.h3);

  check("no page errors in the host", errors.length === 0, errors);

  // ---- 4. A waiting call left alone past the host's client timeout (its errors are expected) -------------------------------
  if (timeoutCheck) {
    const t = await callTool(page, "show_card", { html: `<div class="options"><div class="option" data-choice="a"><h3>A</h3></div></div>`, title: "slow.html" });
    await t.locator('[data-choice="a"]').waitFor();
    console.log("  …waiting 65 s for the host's client timeout");
    await page.waitForTimeout(65_000);
    const r = await panel(page, "ERROR").catch(() => page.locator("body").innerText());
    check("timeout: the host gave up on the waiting call", /timed out|timeout/i.test(r), r.slice(0, 200));
    await t.locator('[data-choice="a"]').click();
    await t.locator("#vcx-send").click();
    const m = await panel(page, "Messages");
    check("timeout: after it, Send still reaches the chat (ui/message)", m.includes('"choices": [\n    "a"\n  ]'), m.slice(0, 200));
  }

  await page.close();
}

main()
  .catch((e) => {
    console.error(e);
    console.error("page errors:", errors);
    failures.push(String(e));
  })
  .finally(async () => {
    await closeBrowser();
    for (const c of children) c.kill();
    console.log(failures.length ? `\n${failures.length} failed` : "\nall passed");
    process.exit(failures.length ? 1 : 0);
  });
