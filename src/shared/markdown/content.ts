import type { CodeHighlighter, MarkdownDocument, RenderOptions } from "@tanstack/markdown";
import { renderHtml } from "@tanstack/markdown/html";
import { parseMarkdown } from "@tanstack/markdown/parser";
import { CONTENT_PROFILES, type ContentProfile } from "./profiles.js";

/**
 * The source as a TanStack Markdown document tree: plain data that survives `JSON.stringify`, and the
 * same tree for the same source and profile. Parse once and hand the tree to every renderer; parse
 * options cannot change a tree after it is built.
 */
export function parseContent(source: string, profile: ContentProfile): MarkdownDocument {
  return parseMarkdown(source, CONTENT_PROFILES[profile]);
}

export interface ContentHtmlOptions {
  /**
   * An external syntax highlighter, the only way code gets token markup; vc ships none. It returns
   * the contents of the renderer's own `<code>` element, inserted without escaping, so it must
   * escape the code itself and must not come from untrusted input.
   */
  highlighter?: CodeHighlighter;
}

/** The source, or a tree from `parseContent` with the same profile, as an HTML string. */
export function renderContentHtml(input: string | MarkdownDocument, profile: ContentProfile, options: ContentHtmlOptions = {}): string {
  const document = typeof input === "string" ? parseContent(input, profile) : input;
  const render: RenderOptions = { ...CONTENT_PROFILES[profile] };
  if (options.highlighter) render.highlighter = options.highlighter;
  return renderHtml(document, render);
}
