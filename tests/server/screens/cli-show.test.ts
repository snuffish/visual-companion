import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { cliShow, CliShowError, showImageName, type CliShowDeps } from "../../../src/server/screens/cli-show.js";
import { ScreenBroker } from "../../../src/server/screens/show-screen.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]).toString("base64");

function setup(over: Partial<CliShowDeps> = {}) {
  const files = new SessionFiles(tempDir(), "app");
  files.session = "11111111-2222-3333-4444-555555555555";
  const broker = new ScreenBroker(files, { onScreen: () => {}, onClosed: () => {} }, (id) => `/cap/c/${id}`);
  broker.setSession(files.session);
  const notices: string[] = [];
  const setWaiting = vi.fn();
  const deps: CliShowDeps = { broker, files, notice: (t) => notices.push(t), stopped: () => false, setWaiting, ...over };
  return { files, broker, deps, notices, setWaiting };
}

const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(CliShowError);
  return e as CliShowError;
};

describe("screens/cli-show.ts", () => {
  it("shows the screen, tells the vc user, and answers with the pick, logged as via vc show", async () => {
    const { files, broker, deps, notices, setWaiting } = setup();
    const answer = cliShow(deps, { file: "q.html", html: "<p>q</p>" }, new AbortController().signal);
    const card = broker.current()!;
    expect(card.file).toBe("q.html");
    expect(notices[0]).toMatch(/A terminal session sent q\.html with vc show/);
    expect(setWaiting).toHaveBeenLastCalledWith(true);
    expect(broker.submit(card.id, { choices: ["a"], message: "ok" })).toEqual({ ok: true });
    expect(await answer).toMatchObject({ status: "sent", file: "q.html", result: { choices: ["a"], message: "ok" } });
    expect(setWaiting).toHaveBeenLastCalledWith(false);
    expect(readFileSync(join(files.dir, "results.jsonl"), "utf8")).toContain('"via":"vc show"');
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **From:** a terminal session (`vc show`)");
    expect(readFileSync(join(files.dir, "screens.jsonl"), "utf8")).toMatch(/"file":"q.html".*"via":"cli"/);
  });

  it("writes the linked images under the names vc show rewrote the HTML to", async () => {
    const { files, broker, deps } = setup();
    void cliShow(deps, { file: "pics.html", html: "x", images: [{ ext: "png", data: PNG }, { ext: "jpg", data: JPG }] }, new AbortController().signal);
    expect(showImageName("pics.html", 1, "png")).toBe("pics-img1.png");
    expect(readFileSync(join(files.content, "pics-img1.png"))).toEqual(Buffer.from(PNG, "base64"));
    expect(existsSync(join(files.content, "pics-img2.jpg"))).toBe(true);
    broker.cancel("stopped");
  });

  it("refuses bad input, a full inbox and a stopped session without writing a file", async () => {
    const { files, broker, deps } = setup();
    const sig = new AbortController().signal;
    expect((await refusal(cliShow(deps, null, sig))).status).toBe(400);
    expect((await refusal(cliShow(deps, { file: "contract-x.html", html: "" }, sig))).message).toMatch(/vc's own/);
    expect((await refusal(cliShow(deps, { file: "../x.html", html: "" }, sig))).message).toMatch(/must look like/);
    expect((await refusal(cliShow(deps, { file: "a.html", html: "", images: [{ ext: "svg", data: "PHN2Zy8+" }] }, sig))).message).toMatch(/needs ext/);
    expect((await refusal(cliShow(deps, { file: "a.html", html: "", images: [{ ext: "png", data: JPG }] }, sig))).message).toMatch(/not a png/);
    expect((await refusal(cliShow(deps, { file: "a.html", html: "", images: Array(17).fill({ ext: "png", data: PNG }) }, sig))).message).toMatch(/at most 16/);
    expect((await refusal(cliShow({ ...deps, stopped: () => true }, { file: "a.html", html: "" }, sig))).status).toBe(409);
    expect(readdirSync(files.content)).toEqual([]);

    // Eight askers wait already (main and seven subagents): vc show is the ninth.
    void broker.show("claude.html", "<p>Claude's own</p>");
    for (let i = 1; i < 8; i++) void broker.show(`s${i}.html`, "s", undefined, { asker: { kind: "subagent", id: `t${i}` } });
    const busy = await refusal(cliShow(deps, { file: "a.html", html: "", images: [{ ext: "png", data: PNG }] }, sig));
    expect(busy.status).toBe(409);
    expect(busy.message).toMatch(/8 screens wait/);
    expect(readdirSync(files.content)).not.toContain("a.html");
    expect(broker.openScreens()).toHaveLength(8);
  });

  it("waits beside Claude's own screen; each Send answers only its screen", async () => {
    const { broker, deps } = setup();
    const claude = broker.show("claude.html", "c");
    const answer = cliShow(deps, { file: "q.html", html: "q" }, new AbortController().signal);
    expect(broker.openScreens().map((c) => [c.file, c.asker?.kind])).toEqual([
      ["claude.html", "main"],
      ["q.html", "cli"],
    ]);
    const q = broker.openScreens()[1]!;
    expect(broker.submit(q.id, { choices: ["b"] })).toEqual({ ok: true });
    expect(await answer).toMatchObject({ status: "sent", file: "q.html" });
    expect(broker.current()?.file).toBe("claude.html");
    broker.cancel("stopped");
    expect(await claude).toEqual({ status: "cancelled", file: "claude.html" });
  });

  it("the caller going away cancels its screen as caller-gone, and leaves a newer screen alone", async () => {
    const { files, broker, deps, setWaiting } = setup();
    const ac = new AbortController();
    const answer = cliShow(deps, { file: "q.html", html: "q" }, ac.signal);
    ac.abort();
    expect(await answer).toEqual({ status: "cancelled", file: "q.html" });
    expect(broker.current()).toBeNull();
    expect(readFileSync(join(files.dir, "screens.jsonl"), "utf8")).toContain('"reason":"caller-gone"');
    expect(setWaiting).toHaveBeenLastCalledWith(false);

    void broker.show("one.html", "1");
    const old = broker.current()!.id;
    void broker.show("two.html", "2");
    expect(broker.cancelIf(old, "caller-gone")).toBe(false);
    expect(broker.current()?.file).toBe("two.html");
  });

  it("answers superseded when another vc show replaces it", async () => {
    const { broker, deps, setWaiting } = setup();
    const answer = cliShow(deps, { file: "q.html", html: "q" }, new AbortController().signal);
    void broker.show("claude.html", "c");
    const second = cliShow(deps, { file: "q2.html", html: "q" }, new AbortController().signal);
    expect(await answer).toEqual({ status: "superseded", file: "q.html" });
    expect(broker.openScreens().map((c) => c.file)).toEqual(["claude.html", "q2.html"]);
    // The newer call still waits, so vc must not stop as idle.
    expect(setWaiting.mock.calls).toEqual([[true]]);
    broker.submit(broker.openScreens()[1]!.id, { choices: [] });
    await second;
    expect(setWaiting.mock.calls).toEqual([[true], [false]]);
  });

  it("removes the images it wrote when the screen cannot be shown", async () => {
    const { files, broker, deps } = setup();
    // Taken between the name check and the show: the show throws after the images are written.
    const show = broker.show.bind(broker);
    broker.show = (() => {
      throw new Error("q.html already exists");
    }) as typeof broker.show;
    try {
      await expect(cliShow(deps, { file: "q.html", html: "q", images: [{ ext: "png", data: PNG }, { ext: "jpg", data: JPG }] }, new AbortController().signal)).rejects.toThrow(/already exists/);
    } finally {
      broker.show = show;
    }
    expect(readdirSync(files.content)).toEqual([]);
    // The same names are free again on the next try.
    void cliShow(deps, { file: "q.html", html: "q", images: [{ ext: "png", data: PNG }] }, new AbortController().signal);
    expect(existsSync(join(files.content, "q-img1.png"))).toBe(true);
    broker.cancel("stopped");
  });

  it("saves pasted images as files and drops pen strokes from drawings", async () => {
    const { files, broker, deps } = setup();
    const answer = cliShow(deps, { file: "q.html", html: "q" }, new AbortController().signal);
    const id = broker.current()!.id;
    const drawing = { x: 1, y: 2, w: 3, h: 4, width: 800, note: "here", elements: [], kind: "mark", strokes: [[[1, 1], [2, 2]]] };
    expect(broker.submit(id, { choices: [], drawings: [drawing] }, [{ mimeType: "image/png", data: PNG }])).toEqual({ ok: true });
    const out = (await answer) as { result: { drawings: Record<string, unknown>[] }; pastedImages: string[] };
    expect(out.pastedImages).toEqual([join(files.content, "q-pasted-1.png")]);
    expect(readFileSync(out.pastedImages[0]!)).toEqual(Buffer.from(PNG, "base64"));
    expect(out.result.drawings[0]).not.toHaveProperty("strokes");
    expect(out.result.drawings[0]).toMatchObject({ note: "here" });
  });
});
