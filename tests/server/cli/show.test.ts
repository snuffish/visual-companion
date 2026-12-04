import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { RunInfo } from "../../../src/server/cli/running.js";
import { collectImages, pickTarget, runShow, type HttpFn } from "../../../src/server/cli/show.js";
import { FakeClock, tempDir } from "../helpers.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);
const run = (pid: number, port: number, cwd = "/r"): RunInfo => ({ pid, port, token: `tok${pid}`, cwd, repo: "/r/.git", at: pid });

describe("server/cli/show.ts collectImages", () => {
  it("sends images next to the screen and rewrites their links to files/<name>", () => {
    const dir = tempDir();
    mkdirSync(join(dir, "img"));
    writeFileSync(join(dir, "img", "a.png"), PNG);
    writeFileSync(join(dir, "b.JPEG"), "jpg");
    const html = `<img src="img/a.png" alt=x><img class=y src='./img/a.png?v=2'><div style="background:url(b.JPEG)"></div><img src="data:image/png;base64,AA">`;
    const r = collectImages(html, dir, "shot.html");
    expect(r.html).toBe(`<img src="files/shot-img1.png" alt=x><img class=y src='files/shot-img1.png'><div style="background:url(files/shot-img2.jpg)"></div><img src="data:image/png;base64,AA">`);
    expect(r.images).toEqual([{ ext: "png", data: PNG.toString("base64") }, { ext: "jpg", data: Buffer.from("jpg").toString("base64") }]);
    expect(r.warnings).toEqual([]);
  });

  it("leaves remote, SVG, missing and outside links alone, with a warning each", () => {
    const dir = tempDir();
    const outside = tempDir();
    writeFileSync(join(outside, "secret.png"), PNG);
    writeFileSync(join(dir, "logo.svg"), "<svg/>");
    symlinkSync(join(outside, "secret.png"), join(dir, "link.png"));
    const html = `<img src="https://x.test/a.png"><img src="logo.svg"><img src="gone.png"><img src="../${outside.split("/").pop()}/secret.png"><img src="link.png"><img src="${join(outside, "secret.png")}">`;
    const r = collectImages(html, dir, "s.html");
    expect(r.html).toBe(html);
    expect(r.images).toEqual([]);
    expect(r.warnings.map((w) => w.replace(/^.*?: /, ""))).toEqual([
      "not a local file; the screen cannot load it",
      "SVG is not supported (it can carry script); use PNG",
      "file not found",
      expect.stringMatching(/^outside /),
      expect.stringMatching(/^outside /),
      expect.stringMatching(/^outside /),
    ]);
  });
});

describe("server/cli/show.ts pickTarget", () => {
  it("takes the only vc, or the one on --port; refuses none or several", () => {
    expect(pickTarget([run(1, 4001)], null).port).toBe(4001);
    expect(pickTarget([run(1, 4001), run(2, 4002)], 4002).pid).toBe(2);
    expect(() => pickTarget([], null)).toThrow(/No vc is running for this repository/);
    expect(() => pickTarget([run(1, 4001), run(2, 4002, "/r/wt")], null)).toThrow(/2 vc apps.*\n  --port 4001  \(\/r\)\n  --port 4002  \(\/r\/wt\)/s);
    expect(() => pickTarget([run(1, 4001)], 5000)).toThrow(/port 5000\. Running: 4001/);
  });
});

/** A vc that answers the pid probe and then whatever `answer` gives; it honors the abort signal. */
function fakeVc(answer: (signal?: AbortSignal) => Promise<{ status: number; text: string }>, pid = 1): { http: HttpFn; posts: { headers?: Record<string, string>; body?: string }[] } {
  const posts: { headers?: Record<string, string>; body?: string }[] = [];
  const http: HttpFn = async (_port, opts) => {
    if (opts.path === "/api/vc") return { status: 200, text: JSON.stringify({ pid }) };
    posts.push({ headers: opts.headers, body: opts.body });
    return answer(opts.signal);
  };
  return { http, posts };
}
const hang = (signal?: AbortSignal) => new Promise<never>((_, fail) => signal?.addEventListener("abort", () => fail(new Error("aborted"))));

function screen(html = "<p>q</p>") {
  const dir = tempDir();
  writeFileSync(join(dir, "q.html"), html);
  return join(dir, "q.html");
}

describe("server/cli/show.ts runShow", () => {
  const base = (http: HttpFn, extra: Partial<Parameters<typeof runShow>[1]> = {}) => {
    const log: string[] = [];
    return { log, deps: { root: "/a", repo: "/r/.git", list: () => [run(1, 4001)], http, log: (l: string) => log.push(l), ...extra } };
  };

  it("posts the screen with the token and prints the answer: exit 0 sent, 3 otherwise", async () => {
    const vc = fakeVc(async () => ({ status: 200, text: '{"status":"sent","file":"q.html","result":{"choices":["a"]}}' }));
    const { deps, log } = base(vc.http);
    expect(await runShow({ file: screen(), port: null, timeoutSec: null }, deps)).toEqual({ stdout: '{"status":"sent","file":"q.html","result":{"choices":["a"]}}\n', code: 0 });
    expect(vc.posts[0]!.headers!.Authorization).toBe("Bearer tok1");
    expect(JSON.parse(vc.posts[0]!.body!)).toEqual({ file: "q.html", html: "<p>q</p>" });
    expect(log).toEqual(["Waiting for an answer in vc at http://127.0.0.1:4001/ …"]);

    const superseded = fakeVc(async () => ({ status: 200, text: '{"status":"superseded","file":"q.html"}' }));
    expect((await runShow({ file: screen(), port: null, timeoutSec: null }, base(superseded.http).deps)).code).toBe(3);
  });

  it("errors with exit 1: no vc, a reused pid, a dead port, a refusal, a bad token, vc stopping", async () => {
    const q = { file: screen(), port: null, timeoutSec: null };
    const cases: [ReturnType<typeof base>, RegExp][] = [
      [base(fakeVc(async () => ({ status: 200, text: "{}" })).http, { list: () => [] }), /No vc is running/],
      [base(fakeVc(async () => ({ status: 200, text: "{}" }), 99).http), /no longer that vc \(pid 1\)/],
      [base(async () => Promise.reject(new Error("ECONNREFUSED"))), /not answering/],
      [base(fakeVc(async () => ({ status: 409, text: '{"error":"vc is waiting for an answer on x.html"}' })).http), /waiting for an answer on x\.html/],
      [base(fakeVc(async () => ({ status: 401, text: '{"error":"Unauthorized"}' })).http), /refused the token/],
      [base(fakeVc(async () => Promise.reject(new Error("socket hang up"))).http), /vc stopped before an answer came \(socket hang up\)/],
    ];
    for (const [{ deps, log }, msg] of cases) {
      expect(await runShow(q, deps)).toEqual({ stdout: "", code: 1 });
      expect(log.join("\n")).toMatch(msg);
    }
    const missing = base(fakeVc(hang).http);
    expect((await runShow({ file: "/nope/q.html", port: null, timeoutSec: null }, missing.deps)).code).toBe(1);
    expect(missing.log[0]).toMatch(/cannot read/);
  });

  it("--timeout gives up and prints cancelled with exit 3; Ctrl-C prints nothing, exit 130", async () => {
    const clock = new FakeClock();
    const timed = runShow({ file: screen(), port: null, timeoutSec: 30 }, base(fakeVc(hang).http, { clock }).deps);
    await new Promise((r) => setTimeout(r, 0));
    clock.advance(30_000);
    expect(await timed).toEqual({ stdout: '{"status":"cancelled","file":"q.html","reason":"timeout"}\n', code: 3 });

    const ctrlC = new AbortController();
    const interrupted = runShow({ file: screen(), port: null, timeoutSec: null }, base(fakeVc(hang).http, { signal: ctrlC.signal }).deps);
    await new Promise((r) => setTimeout(r, 0));
    ctrlC.abort();
    expect(await interrupted).toEqual({ stdout: "", code: 130 });
  });
});
