// @vitest-environment jsdom
import type { MarkdownDocument } from "@tanstack/markdown";
import { Markdown } from "@tanstack/markdown/react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { parseContent, renderContentHtml } from "../../../src/shared/markdown/content";
import { CONTENT_PROFILES, type ContentProfile } from "../../../src/shared/markdown/profiles";

const PROFILES = Object.keys(CONTENT_PROFILES) as ContentProfile[];

const REPLY = [
  "## Plan",
  "",
  "The total is off by one cent in `cartTotal`. See [the test](https://example.com/t) and the note[^1].",
  "",
  "1. Round once, at the end",
  "2. Keep **cents** as integers",
  "   - [x] add a test",
  "   - [ ] fix ~~float~~ math",
  "",
  "> Rounding each line adds up.",
  "",
  "| Line | Cents |",
  "| :--- | ----: |",
  "| a    | 10    |",
  "",
  "```ts {2}",
  "const total = items.reduce((s, i) => s + i.cents, 0);",
  "return total / 100;",
  "```",
  "",
  "---",
  "",
  "[^1]: Seen in the cart-total debug record.",
  "",
].join("\n");

describe("content profiles: safe defaults", () => {
  const hostile = [
    "<script>alert(1)</script>",
    "",
    '<img src=x onerror="alert(1)">',
    "",
    "[click](javascript:alert(1)) and ![pic](javascript:alert(2)) and [data](data:text/html,<b>x</b>)",
  ].join("\n");

  it.each(PROFILES)("%s escapes raw HTML and drops executable URLs", (profile) => {
    const html = renderContentHtml(hostile, profile);
    expect(html).not.toMatch(/<script|<img src=x|onerror="/i);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/(href|src)="\s*(javascript|data):/i);
    expect(html).toContain("click");
    const parsed = parseContent(hostile, profile);
    expect(JSON.stringify(parsed)).not.toMatch(/"type":"(html|inlineHtml)"/);
  });

  it("never enables raw HTML, a URL policy or heading ids", () => {
    for (const profile of PROFILES) {
      const options = CONTENT_PROFILES[profile];
      expect(options.allowHtml).toBeUndefined();
      expect(options.urlTransform).toBeUndefined();
      expect(options.headingIds).toBe(false);
      expect(Object.isFrozen(options)).toBe(true);
    }
  });
});

describe("content profiles: a serializable, deterministic tree", () => {
  it.each(PROFILES)("%s gives the same tree and HTML every time, and after a JSON round trip", (profile) => {
    const first = parseContent(REPLY, profile);
    const second = parseContent(REPLY, profile);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    const restored = JSON.parse(JSON.stringify(first)) as MarkdownDocument;
    expect(restored).toEqual(first);
    expect(renderContentHtml(restored, profile)).toBe(renderContentHtml(first, profile));
    expect(renderContentHtml(REPLY, profile)).toBe(renderContentHtml(first, profile));
  });

  it("parses the reply's tables, task lists, footnotes and fence metadata", () => {
    const types = parseContent(REPLY, "reply").children.map((n) => n.type);
    expect(types).toEqual(["heading", "paragraph", "list", "blockquote", "table", "code", "thematicBreak", "footnotes"]);
    const code = parseContent(REPLY, "reply").children.find((n) => n.type === "code");
    expect(code).toMatchObject({ lang: "ts", highlightLines: [2] });
  });
});

describe("content profiles: only the syntax each surface needs", () => {
  it("leaves bare URLs as text: autolinks are not enabled", () => {
    expect(renderContentHtml("Open https://example.com now", "reply")).not.toContain("<a ");
  });

  it("reads a leading --- as frontmatter in a file only", () => {
    const source = "---\nname: explain\n---\n\n# Map";
    expect(parseContent(source, "file").frontmatter).toBe("name: explain");
    for (const profile of ["reply", "record"] as const) {
      expect(parseContent(source, profile).frontmatter).toBeUndefined();
      expect(renderContentHtml(source, profile)).toContain("<hr");
    }
  });

  it("puts no id on headings", () => {
    expect(renderContentHtml("# Install\n\n## Install", "record")).not.toContain("id=");
  });
});

describe("reply profile: accumulated streaming without carried state", () => {
  const updates = Array.from({ length: REPLY.length }, (_, i) => REPLY.slice(0, i + 1));

  it("renders each update from its text alone, in any order", () => {
    const forward = updates.map((u) => renderContentHtml(u, "reply"));
    const backward = [...updates].reverse().map((u) => renderContentHtml(u, "reply")).reverse();
    expect(backward).toEqual(forward);
  });

  it("hides a half-written trailing heading, list item or quote", () => {
    expect(renderContentHtml("Intro\n\n## ", "reply")).toBe(renderContentHtml("Intro", "reply"));
    expect(renderContentHtml("Intro\n\n- one\n- ", "reply")).toBe(renderContentHtml("Intro\n\n- one", "reply"));
    expect(renderContentHtml("Intro\n\n> ", "reply")).toBe(renderContentHtml("Intro", "reply"));
    expect(renderContentHtml("Intro\n\n## ", "record")).toContain("<h2");
  });

  it("renders the complete reply the same as a finished record", () => {
    expect(renderContentHtml(REPLY, "reply")).toBe(renderContentHtml(REPLY, "record"));
  });
});

describe("syntax highlighting is an external integration", () => {
  it("escapes code and adds no token markup by default", () => {
    const html = renderContentHtml("```html\n<b onclick=x>hi</b>\n```", "reply");
    expect(html).toContain('class="language-html"');
    expect(html).toContain("&lt;b onclick=x&gt;hi&lt;/b&gt;");
    expect(html).not.toContain("<span");
  });

  it("fills the renderer's own <code> with an injected highlighter's output", () => {
    const highlighter = vi.fn((code: string) => `<span class="tok">${code.replace(/</g, "&lt;")}</span>`);
    const html = renderContentHtml("```ts {1}\nconst a = 1 < 2;\n```", "reply", { highlighter });
    expect(highlighter).toHaveBeenCalledWith("const a = 1 < 2;", "ts", expect.objectContaining({ highlightLines: [1] }));
    expect(html).toMatch(/<pre[^>]*><code[^>]*><span class="tok">const a = 1 &lt; 2;<\/span><\/code><\/pre>/);
  });
});

describe("HTML and React render the same tree", () => {
  /**
   * The markup as a DOM tree, serialized again: the two renderers are equal as trees, not bytes
   * (void tags, boolean attributes, entities). Whitespace that does not render is dropped: text that is
   * only whitespace, and whitespace before a block (a nested list after an item's text). So is React's
   * `readonly` on task checkboxes, which only silences its controlled-input warning.
   */
  const BLOCKS = new Set(["UL", "OL", "P", "PRE", "BLOCKQUOTE", "TABLE"]);
  const tree = (html: string) => {
    const root = document.createElement("template");
    root.innerHTML = html;
    const walk = (node: Node) => {
      for (const child of [...node.childNodes]) {
        if (child.nodeType !== Node.TEXT_NODE) walk(child);
        else if (!child.textContent?.trim()) child.remove();
        else if (child.nextSibling && BLOCKS.has(child.nextSibling.nodeName)) child.textContent = child.textContent.trimEnd();
      }
      if (node instanceof Element) node.removeAttribute("readonly");
    };
    walk(root.content);
    return root.innerHTML;
  };

  it.each(PROFILES)("%s", (profile) => {
    const parsed = parseContent(REPLY, profile);
    const react = renderToStaticMarkup(<Markdown {...CONTENT_PROFILES[profile]}>{parsed}</Markdown>);
    expect(tree(react)).toBe(tree(renderContentHtml(parsed, profile)));
  });
});
