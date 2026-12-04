import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { httpRequest } from "../../../src/server/cli/show.js";
import { AppServer, CLI_SHOW_MAX_BYTES } from "../../../src/server/http/http.js";
import { cliShow } from "../../../src/server/screens/cli-show.js";
import { Hub } from "../../../src/server/session/hub.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const TOKEN = "t".repeat(32);
let server: AppServer;
let hub: Hub;
let files: SessionFiles;
let port: number;

beforeEach(async () => {
  files = new SessionFiles(tempDir(), "app");
  hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, graceMs: 50 });
  server = new AppServer({
    hub,
    screenCap: "c".repeat(32),
    webDist: tempDir(),
    runtimeDist: tempDir(),
    cliShow: { token: TOKEN, pid: 4242, handle: (body, signal) => cliShow({ broker: hub.screens, files, notice: (t) => hub.notice(t), stopped: () => hub.isStopped }, body, signal) },
  });
  port = await server.listen(0);
});

afterEach(async () => {
  await server.close();
});

const post = (body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) =>
  httpRequest(port, { method: "POST", path: "/api/show", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body), signal });

describe("server/http.ts POST /api/show (vc show)", () => {
  it("GET /api/vc names the pid, so vc show knows the port is still this vc", async () => {
    const r = await httpRequest(port, { method: "GET", path: "/api/vc" });
    expect(r).toEqual({ status: 200, text: '{"pid":4242}' });
  });

  it("refuses a missing, wrong or non-Bearer token, any browser request, a foreign Host and non-JSON", async () => {
    const statuses = await Promise.all([
      post({ file: "a.html", html: "" }, { Authorization: "" }),
      post({ file: "a.html", html: "" }, { Authorization: `Bearer ${"x".repeat(32)}` }),
      post({ file: "a.html", html: "" }, { Authorization: `Basic ${TOKEN}` }),
      post({ file: "a.html", html: "" }, { Origin: `http://127.0.0.1:${port}` }),
      post({ file: "a.html", html: "" }, { "Sec-Fetch-Site": "same-origin" }),
      post({ file: "a.html", html: "" }, { Host: `evil.example:${port}` }),
      post({ file: "a.html", html: "" }, { "Content-Type": "text/plain" }),
      post("{not json"),
      post({ file: "compare-a.html", html: "" }),
      httpRequest(port, { method: "PUT" as "POST", path: "/api/show" }),
    ]);
    expect(statuses.map((r) => r.status)).toEqual([401, 401, 401, 403, 403, 403, 415, 400, 400, 405]);
    expect(JSON.parse(statuses[8]!.text).error).toMatch(/vc's own/);
    expect(hub.screens.current()).toBeNull();
  });

  it("refuses a body over the cap, by Content-Length or while it streams", async () => {
    expect((await post("x", { "Content-Length": String(CLI_SHOW_MAX_BYTES + 1) }).catch(() => ({ status: -1 }))).status).toBe(413);
    const streamed = await new Promise<number>((done) => {
      const req = request({ host: "127.0.0.1", port, method: "POST", path: "/api/show", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" } }, (res) => done(res.statusCode ?? 0));
      req.on("error", () => done(-1));
      const chunk = Buffer.alloc(1024 * 1024, "x");
      for (let i = 0; i < 11; i++) req.write(chunk);
      req.end();
    });
    expect(streamed).toBe(413);
  });

  it("shows the screen and answers with the user's pick once they press Send", async () => {
    hub.setContext({ sessionId: "11111111-2222-3333-4444-555555555555" });
    const answer = post({ file: "q.html", html: "<p>q</p>" });
    await vi.waitFor(() => expect(hub.screens.current()?.file).toBe("q.html"));
    hub.handle({ send: () => {} }, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["b"] } });
    const r = await answer;
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ status: "sent", file: "q.html", result: { choices: ["b"] } });
    expect(readFileSync(join(files.dir, "results.jsonl"), "utf8")).toContain('"via":"vc show"');
  });

  it("answers 409 when 8 screens wait, or once Claude Code stopped", async () => {
    void hub.screens.show("claude.html", "c");
    for (let i = 1; i < 8; i++) void hub.screens.show(`s${i}.html`, "s", undefined, { asker: { kind: "subagent", id: `t${i}` } });
    const busy = await post({ file: "q.html", html: "q" });
    expect(busy.status).toBe(409);
    expect(JSON.parse(busy.text).error).toMatch(/8 screens wait/);
    hub.stop();
    expect((await post({ file: "q2.html", html: "q" })).status).toBe(409);
  });

  it("cancels the screen as caller-gone when the caller hangs up (Ctrl-C, its timeout)", async () => {
    hub.setContext({ sessionId: "11111111-2222-3333-4444-555555555555" });
    const ac = new AbortController();
    const answer = post({ file: "q.html", html: "q" }, {}, ac.signal).catch((e: Error) => e);
    await vi.waitFor(() => expect(hub.screens.current()?.file).toBe("q.html"));
    ac.abort();
    expect(await answer).toBeInstanceOf(Error);
    await vi.waitFor(() => expect(hub.screens.current()).toBeNull());
    expect(readFileSync(join(files.dir, "screens.jsonl"), "utf8")).toContain('"reason":"caller-gone"');
  });

  it("is not there when the app has no vc show route", async () => {
    const plain = new AppServer({ hub, screenCap: "c".repeat(32), webDist: tempDir(), runtimeDist: tempDir() });
    const p = await plain.listen(0);
    expect((await httpRequest(p, { method: "GET", path: "/api/vc" })).status).toBe(404);
    expect((await httpRequest(p, { method: "POST", path: "/api/show", headers: { Authorization: `Bearer ${TOKEN}` }, body: "{}" })).status).toBe(404);
    await plain.close();
  });
});
