import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import type { Contract } from "../../../src/server/decisions/contract.js";
import { inlineImage, markTags, renderExport, type ExportInput } from "../../../src/server/decisions/export.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const png = () => {
  const p = new PNG({ width: 2, height: 2 });
  p.data.fill(0xff);
  return PNG.sync.write(p);
};

/** The srcdoc of the n-th screen iframe, unescaped. */
const srcdoc = (html: string, n = 0) =>
  [...html.matchAll(/srcdoc="([^"]*)"/g)][n]![1]!.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function input(over: Partial<ExportInput> = {}): ExportInput {
  const dir = tempDir();
  mkdirSync(join(dir, "content"));
  return {
    cwd: "/home/u/shop",
    session: "abc",
    date: new Date("2026-12-03T10:00:00Z"),
    screens: [{ file: "layout.html", html: '<div class="options"><div class="option" data-choice="a">A</div><div class="option" data-choice="b">B</div></div>' }],
    lines: [],
    contracts: [],
    frameCss: ".option.selected{border-color:blue}",
    contentDir: join(dir, "content"),
    sessionDir: dir,
    ...over,
  };
}

describe("server/export.ts", () => {
  it("markTags adds a class to the tags whose attribute is one of the values, keeping their own classes", () => {
    const html = '<div class="option" data-choice="a">A</div><section data-choice="b">B</section><i data-choice="c"></i>';
    expect(markTags(html, "data-choice", ["a", "b"], "selected")).toBe('<div class="option selected" data-choice="a">A</div><section class="selected" data-choice="b">B</section><i data-choice="c"></i>');
    expect(markTags(html, "data-choice", [], "selected")).toBe(html);
  });

  it("inlineImage reads images inside the folder only, and nothing else", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "a.png"), png());
    writeFileSync(join(dir, "a.txt"), "x");
    expect(inlineImage(dir, "a.png")).toMatch(/^data:image\/png;base64,/);
    expect(inlineImage(dir, join(dir, "a.png"))).toMatch(/^data:image\/png;base64,/);
    expect(inlineImage(dir, "a.txt")).toBeNull();
    expect(inlineImage(dir, "../etc/passwd.png")).toBeNull();
    expect(inlineImage(dir, "missing.png")).toBeNull();
  });

  it("renders each screen as a sandboxed static copy with the picks marked, and what the user sent under it", () => {
    const i = input({
      lines: [
        { screen: "layout.html", choices: ["a"], timestamp: 1 },
        {
          screen: "layout.html",
          choices: ["b"],
          labels: { a: "Sidebar", b: "Toolbar" },
          recommended: ["a"],
          followedRecommendation: false,
          message: "Toolbar <fits> better",
          verdict: "defer",
          scores: { a: { Speed: 2 }, b: { Speed: 5 } },
          comments: [{ selector: "#x", note: "too tall", choice: "b" }],
          head: "1234567890abcdef",
        },
      ],
    });
    const html = renderExport(i);
    expect(html).toContain("<title>shop: Visual Companion session, 2026-12-03</title>");
    expect(html).toContain('<iframe sandbox title="layout.html"');
    const doc = srcdoc(html);
    // The last pick wins; scripts cannot run (no allow-scripts) and nothing loads from the network.
    expect(doc).toContain('<div class="option selected" data-choice="b">');
    expect(doc).toContain('<div class="option" data-choice="a">');
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain(".option.selected{border-color:blue}");
    expect(html).toContain("<b>Picked:</b> Toolbar <code>b</code>");
    expect(html).toContain("<b>overridden</b>");
    expect(html).toContain("Toolbar &lt;fits&gt; better");
    expect(html).toContain("<b>Answer:</b> Deferred");
    expect(html).toContain("<th>Speed</th>");
    expect(html).toContain("too tall");
    expect(html).toContain("<code>1234567890ab</code>");
    expect(html).not.toMatch(/<script/i);
  });

  it("inlines the screen's files/ images and the drawing crops, and lists screens not sent", () => {
    const i = input();
    writeFileSync(join(i.contentDir, "shot.png"), png());
    mkdirSync(join(i.sessionDir, "drawings"));
    writeFileSync(join(i.sessionDir, "drawings", "layout-1.png"), png());
    i.screens.push({ file: "photo.html", html: '<img src="files/shot.png" alt="s"><img src="https://example.com/x.png">' });
    i.lines.push({ screen: "layout.html", choices: [], drawings: [{ x: 0, y: 0, w: 10, h: 10, width: 800, note: "fix this gap", elements: [], image: join(i.sessionDir, "drawings", "layout-1.png") }] });
    const html = renderExport(i);
    expect(srcdoc(html, 1)).toMatch(/<img src="data:image\/png;base64,[^"]+" alt="s">/);
    expect(html).toMatch(/<figure><img src="data:image\/png;base64,[^"]+" alt=""><figcaption>fix this gap<\/figcaption>/);
    expect(html).toContain('photo.html</a> <span class="muted">(not sent)</span>');
    expect(html).toContain("Not sent:");
  });

  it("inlines a crop from the session it continues, beside it under the same root, and nothing else there", () => {
    const root = tempDir();
    const sessionDir = join(root, "run-2");
    const earlier = join(root, "run-1", "drawings");
    mkdirSync(join(sessionDir, "content"), { recursive: true });
    mkdirSync(earlier, { recursive: true });
    writeFileSync(join(earlier, "layout-1.png"), png());
    writeFileSync(join(root, "run-1", "other.png"), png());
    const shape = { x: 0, y: 0, w: 10, h: 10, width: 800, elements: [] };
    const i = input({
      sessionDir,
      contentDir: join(sessionDir, "content"),
      lines: [
        {
          screen: "layout.html",
          choices: [],
          drawings: [
            { ...shape, note: "inherited", image: join(earlier, "layout-1.png") },
            { ...shape, note: "outside", image: join(root, "run-1", "other.png") },
          ],
        },
      ],
    });
    const html = renderExport(i);
    expect(html).toMatch(/<img src="data:image\/png;base64,[^"]+" alt=""><figcaption>inherited<\/figcaption>/);
    expect(html.match(/data:image\/png/g)).toHaveLength(1);
  });

  it("inlines a restored screen's files/ images from its own folder", () => {
    const i = input();
    const old = join(tempDir(), "content");
    mkdirSync(old);
    writeFileSync(join(old, "back.png"), png());
    i.screens.push({ file: "lantern.html", html: '<img src="files/back.png" alt="b">', dir: old });
    expect(srcdoc(renderExport(i), 1)).toMatch(/<img src="data:image\/png;base64,[^"]+" alt="b">/);
  });

  it("lists each arrow of a mark as from → to under its crop", () => {
    const i = input();
    i.lines.push({
      screen: "layout.html",
      choices: [],
      drawings: [{ kind: "mark", x: 0, y: 0, w: 10, h: 10, width: 800, note: "move this", elements: [], strokes: [], arrows: [{ from: [0, 0], to: [9, 9], fromElement: "#a", toElement: "#b" }, { from: [0, 0], to: [5, 5] }] }],
    });
    const html = renderExport(i);
    expect(html).toContain('<figcaption>move this<br><span class="muted"><code>#a</code> → <code>#b</code></span><br><span class="muted">(nothing) → (nothing)</span></figcaption>');
  });

  it("lists the contracts with their rows, and an empty session says so", () => {
    const contract: Contract = {
      screen: "layout.html",
      version: 1,
      state: "approved",
      reminded: false,
      file: "contract-layout.html",
      rows: [{ id: "r0", region: "Header", label: "Title", look: "bold", content: "Shop", lines: 2, replaces: "old", agreed: false, note: "smaller" }],
      updatedAt: 1,
      recorded: "docs/decisions/0001-layout.md",
    };
    const html = renderExport(input({ contracts: [contract], lines: [{ type: "compare-approved", screen: "layout.html", head: "feedfacecafe0000" }] }));
    expect(html).toContain("Build contract: layout.html");
    expect(html).toContain("<td>smaller</td>");
    expect(html).toContain("docs/decisions/0001-layout.md");
    expect(html).toContain("<b>Build approved</b> at <code>feedfacecafe</code>");
    expect(renderExport(input({ screens: [] }))).toContain("No screens were shown in this session.");
  });

  it("hub: export-session writes export.html (0600) and sends it to the tab, leaving generated screens out", async () => {
    const files = new SessionFiles(tempDir(), "app1");
    const hub = new Hub({ files, context: { cwd: "/home/u/my shop", forkOf: null, sessionId: "s1" }, screenUrl: (id) => `/cap/c/${id}`, headSha: async () => null });
    hub.configure({ frameCss: () => ".x{}" });
    const got: ServerMsg[] = [];
    const tab: Client = { send: (m) => got.push(m) };
    hub.connect(tab);
    const shown = hub.screens.show("layout.html", '<div data-choice="a">A</div>');
    await Promise.resolve();
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["a"] } });
    await shown;
    void hub.screens.show("contract-layout.html", "<p>contract</p>");
    await Promise.resolve();
    hub.handle(tab, { type: "export-session" });
    const msg = got.find((m): m is Extract<ServerMsg, { type: "session-export" }> => m.type === "session-export")!;
    expect(msg.error).toBeUndefined();
    expect(msg.name).toMatch(/^my-shop-vc-\d{4}-\d{2}-\d{2}\.html$/);
    expect(msg.path).toBe(join(files.dir, "export.html"));
    expect(readFileSync(msg.path!, "utf8")).toBe(msg.html);
    expect(statSync(msg.path!).mode & 0o777).toBe(0o600);
    expect(msg.html).toContain("layout.html");
    expect(msg.html).not.toContain("contract-layout.html");
    expect(srcdoc(msg.html!)).toContain('<div class="selected" data-choice="a">');
    hub.screens.cancel("interrupt");
  });

  it("copies each skill record under the screens, rendered as Markdown with raw HTML escaped", () => {
    const markdown = "# Triage\n\n<script>alert(1)</script>\n\n- **Do** [the fix](javascript:alert(2))\n\n```ts\nconst a = 1 < 2;\n```";
    const i = input({ skillRecords: [{ skill: "triage", slug: "42", path: "/x/.visual-companion/r/triage-42.md", timestamp: 0, markdown }] });
    const html = renderExport(i);
    expect(html).toContain("<h3>Skill record: triage-42.md</h3>");
    expect(html).toContain("/vc:triage, <code>42</code>, saved 1970-01-01T00:00:00.000Z");
    const record = html.slice(html.indexOf('<section class="record">'));
    expect(record).toContain('<div class="md"><h1>Triage</h1>');
    expect(record).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(record).not.toContain("<script");
    expect(record).toContain("<strong>Do</strong>");
    expect(record).not.toContain("javascript:");
    expect(record).toContain('<code class="language-ts">const a = 1 &lt; 2;</code>');
    expect(html.indexOf("Skill record:")).toBeGreaterThan(html.lastIndexOf('class="screen"'));
    expect(renderExport(input())).not.toContain("Skill record:");
  });
});
