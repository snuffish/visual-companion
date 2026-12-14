import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { codeSince, pickHead, renderCode, readCode, CODE_MAX_DIFF } from "../../../src/server/screens/compare-code.js";
import { compareScreen, type CompareDeps } from "../../../src/server/screens/compare.js";
import { renderExport } from "../../../src/server/decisions/export.js";
import { readResultsLog } from "../../../src/server/decisions/decisions.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();

function repo() {
  const dir = tempDir("vc-code-");
  git(dir, "init", "-q", "-b", "main");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "Header.tsx"), "export const Header = () => <h1>Old</h1>;\n");
  writeFileSync(join(dir, "README.md"), "x\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "start");
  return { dir, head: git(dir, "rev-parse", "HEAD") };
}

function png(): Buffer {
  const img = new PNG({ width: 20, height: 20 });
  img.data.fill(255);
  return PNG.sync.write(img);
}

describe("compare-code: the code beside the pixels", () => {
  it("lists committed, uncommitted and untracked changes since the pick, with each diff; symlinks are not read", async () => {
    const { dir, head } = repo();
    writeFileSync(join(dir, "src", "Header.tsx"), "export const Header = () => <h1>New</h1>;\nexport const x = 1;\n");
    git(dir, "commit", "-q", "-am", "header");
    writeFileSync(join(dir, "README.md"), "x\ny\n");
    writeFileSync(join(dir, "src", "Save.tsx"), "a\nb\n");
    symlinkSync("/etc/hostname", join(dir, "src", "link"));
    const code = (await codeSince(dir, head))!;
    expect(code.base).toBe(head);
    expect(code.files.map((f) => [f.path, f.added, f.removed, f.untracked ?? false])).toEqual([
      ["README.md", 1, 0, false],
      ["src/Header.tsx", 2, 1, false],
      ["src/Save.tsx", 3, 0, true],
      ["src/link", null, 0, true],
    ]);
    expect(code.files[1]!.diff).toContain("+export const Header = () => <h1>New</h1>;");
    expect(code.files[3]!.diff).toBe("");
    expect(await codeSince(dir, "0".repeat(40))).toBeNull();
    expect(await codeSince(dir, "HEAD; rm -rf /")).toBeNull();
  });

  it("finds the pick's head, links each file to its diff, and cuts long diffs", () => {
    const sha = "a".repeat(40);
    expect(pickHead([{ screen: "a.html", head: sha }, { type: "compare-approved", screen: "a.html", head: "b".repeat(40) }, { screen: "b.html", head: "c".repeat(40) }], "a.html")).toBe(sha);
    expect(pickHead([{ screen: "a.html", head: null }], "a.html")).toBeNull();
    const html = renderCode({ base: sha, more: 2, files: [{ path: "src/<A>.tsx", added: 3, removed: 1, diff: "+<b>" }] }, "code");
    expect(html).toContain('<a href="#code-1"><code>src/&lt;A&gt;.tsx</code></a>');
    expect(html).toContain('<details class="code-diff" id="code-1">');
    expect(html).toContain("+&lt;b&gt;");
    expect(html).toContain("3 files, +3 −1 (the first 1 listed)");
    expect(CODE_MAX_DIFF).toBe(20_000);
  });

  it("compare_screen shows a Code section from the mockup's pick, and the export links each file to its diff", async () => {
    const { dir, head } = repo();
    const files = new SessionFiles(tempDir(), "s1");
    const hub = new Hub({ files, context: { cwd: dir, forkOf: null, sessionId: null }, screenUrl: (id) => `http://127.0.0.1:2/cap/c/${id}`, headSha: async () => head });
    const tab: Client = { send: () => {} };
    hub.connect(tab);
    const shown = hub.screens.show("layout.html", "<p>mockup</p>");
    await new Promise((r) => setTimeout(r, 20));
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: [] } });
    await shown;
    expect(pickHead(readResultsLog(files.dir), "layout.html")).toBe(head);
    writeFileSync(join(dir, "src", "Header.tsx"), "export const Header = () => <h1>Built</h1>;\n");
    const deps: CompareDeps = {
      broker: hub.screens,
      contracts: hub.contracts,
      files,
      shoot: async (url) => ({ png: png(), finalUrl: url, probes: {} }),
      mockupUrl: (id) => `http://127.0.0.1:2/cap/c/${id}`,
      reservedPorts: () => [1, 2],
      approvedOrigins: new Set(["http://localhost:5173"]),
      askOrigin: async () => true,
      head: async () => head,
      code: (base) => codeSince(dir, base),
    };
    const p = compareScreen(deps, { screen: "layout.html", url: "http://localhost:5173/" });
    for (let i = 0; i < 200 && hub.screens.current()?.file !== "compare-layout-1.html"; i++) await new Promise((r) => setTimeout(r, 5));
    const html = hub.screens.html(hub.screens.current()!.id)!;
    expect(html).toContain("<h3>Code</h3>");
    expect(html).toContain(`Since the pick at <code>${head.slice(0, 12)}</code>: 1 file, +1 −1`);
    expect(html).toContain('<a href="#code-1"><code>src/Header.tsx</code></a>');
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["approve"] } });
    await p;
    const approved = readResultsLog(files.dir).at(-1)!;
    expect(approved).toMatchObject({ type: "compare-approved", code: { base: head, file: "compare-layout-1-code.json", files: ["src/Header.tsx"] } });
    expect(readCode(files.content, "compare-layout-1-code.json")?.files[0]?.path).toBe("src/Header.tsx");
    expect(readCode(files.content, "../escape-code.json")).toBeNull();
    const exp = renderExport({ cwd: dir, session: null, date: new Date(0), screens: [{ file: "layout.html", html: "<p>mockup</p>" }], lines: readResultsLog(files.dir), contracts: [], frameCss: "", contentDir: files.content, sessionDir: files.dir });
    expect(exp).toContain('<a href="#code-s1-1"><code>src/Header.tsx</code></a>');
    expect(exp).toContain('id="code-s1-1"');
    expect(exp).toContain("+export const Header = () =&gt; &lt;h1&gt;Built&lt;/h1&gt;;");
  });

  it("no pick with a commit: no Code section", async () => {
    const files = new SessionFiles(tempDir(), "s1");
    const hub = new Hub({ files, context: { cwd: "/nowhere", forkOf: null, sessionId: null }, screenUrl: (id) => `http://127.0.0.1:2/cap/c/${id}`, headSha: async () => null });
    const tab: Client = { send: () => {} };
    hub.connect(tab);
    const shown = hub.screens.show("layout.html", "<p>m</p>");
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: [] } });
    await shown;
    let asked = false;
    const p = compareScreen(
      { broker: hub.screens, contracts: hub.contracts, files, shoot: async (url) => ({ png: png(), finalUrl: url, probes: {} }), mockupUrl: () => "http://127.0.0.1:2/x", reservedPorts: () => [], approvedOrigins: new Set(["http://localhost:5173"]), askOrigin: async () => true, head: async () => null, code: async () => ((asked = true), null) },
      { screen: "layout.html", url: "http://localhost:5173/" },
    );
    for (let i = 0; i < 200 && hub.screens.current()?.file !== "compare-layout-1.html"; i++) await new Promise((r) => setTimeout(r, 5));
    expect(hub.screens.html(hub.screens.current()!.id)).not.toContain("<h3>Code</h3>");
    expect(asked).toBe(false);
    hub.screens.cancel("stopped");
    await p;
    expect(readFileSync(join(files.dir, "results.jsonl"), "utf8")).not.toContain("compare-approved");
  });
});

describe("compare view notes: compare-submit", () => {
  function setupHub(crop?: (file: string, shapes: never[]) => Promise<{ shapes: { drawing: never; png?: string }[]; error?: string }>) {
    const files = new SessionFiles(tempDir(), "s1");
    const hub = new Hub({ files, context: { cwd: "/r", forkOf: null, sessionId: null }, screenUrl: (id) => `http://127.0.0.1:2/cap/c/${id}`, headSha: async () => null });
    if (crop) hub.configure({ cropScreen: crop as never });
    const got: import("../../../src/shared/protocol.js").ServerMsg[] = [];
    const tab: Client = { send: (m) => got.push(m) };
    hub.connect(tab);
    const sends: { text: string; images: unknown[] }[] = [];
    hub.attachAgent({ sessionId: null, isClosed: false, send: (text: string, _r?: string, images: unknown[] = []) => sends.push({ text, images }), interrupt: async () => {}, close: () => {} } as never);
    void hub.screens.show("layout.html", "<p>1</p>");
    void hub.screens.show("layout-v2.html", "<p id=title>2</p>");
    const [a, b] = hub.screens.history();
    return { hub, tab, got, sends, a: a!, b: b! };
  }
  const result = { choices: [], fields: {}, ranks: {}, sliders: {}, comments: [{ selector: "#title", note: "bigger" }], drawings: [{ x: 1, y: 2, w: 30, h: 20, width: 800, note: "gap", elements: ["#title"] }] };

  it("sends one chat message naming both screens, with the crops; no answer to any screen", async () => {
    const crop = async (_file: string, shapes: never[]) => ({ shapes: shapes.map((s: object) => ({ drawing: { ...s, image: "/x.png" } as never, png: "iVBORw0KGgo=" })) });
    const { hub, tab, got, sends, a, b } = setupHub(crop);
    hub.handle(tab, { type: "compare-submit", before: a.id, after: b.id, result, message: "closer to v1" });
    for (let i = 0; i < 100 && !sends.length; i++) await new Promise((r) => setTimeout(r, 2));
    expect(sends[0]!.text).toContain("The user compared screen `layout-v2.html` (newer) with `layout.html`");
    expect(sends[0]!.text).toContain("closer to v1");
    expect(sends[0]!.text).toContain('1. Comment on `#title`: "bigger"');
    expect(sends[0]!.text).toContain('2. Boxed an area 30×20 px at (1, 2): "gap"; covers `#title`; image 1 below');
    expect(sends[0]!.images).toEqual([{ mimeType: "image/png", data: "iVBORw0KGgo=" }]);
    expect(got.filter((m) => m.type === "compare-sent")).toEqual([{ type: "compare-sent", after: b.id }]);
    // The waiting screen is untouched: this is not its answer.
    expect(hub.screens.current()?.id).toBe(b.id);
  });

  it("refuses unknown screens, malformed notes and empty sends", async () => {
    const { hub, tab, got, sends, a, b } = setupHub();
    const errors = () => got.flatMap((m) => (m.type === "error" ? [m.message] : []));
    hub.handle(tab, { type: "compare-submit", before: a.id, after: "nope", result, message: "" });
    hub.handle(tab, { type: "compare-submit", before: a.id, after: b.id, result: { ...result, comments: [{ selector: 5 }] }, message: "" });
    hub.handle(tab, { type: "compare-submit", before: a.id, after: b.id, result: { ...result, comments: [], drawings: [] }, message: " " });
    for (let i = 0; i < 100 && errors().length < 3; i++) await new Promise((r) => setTimeout(r, 2));
    expect(errors()[0]).toMatch(/shown in this session/);
    expect(errors()[2]).toMatch(/Nothing to send/);
    expect(errors()).toHaveLength(3);
    expect(sends).toHaveLength(0);
  });
});
