import type { ParseOptions } from "@tanstack/markdown";
import { streamingMarkdownExtension } from "@tanstack/markdown/extensions/streaming";

/**
 * The Markdown each vc surface reads, as TanStack Markdown parse options. Each profile enables only
 * the syntax that surface needs; none adds autolinks, callouts, tabs or the docs preset.
 *
 * Every profile keeps the library's safe defaults: `allowHtml` is never set, so raw HTML stays
 * escaped text, and `urlTransform` is never set, so the built-in policy drops executable link and
 * image URLs. Heading ids are off everywhere: the text is Claude's or a record's, and generated ids
 * would collide with the app's own element ids and with each other across replies.
 */
export type ContentProfile = "reply" | "record" | "file";

export const CONTENT_PROFILES: Readonly<Record<ContentProfile, Readonly<ParseOptions>>> = Object.freeze({
  /**
   * Claude's text, while it streams and after. Each update parses the whole accumulated text again;
   * nothing carries over from one update to the next. The streaming extension only drops a trailing
   * half-written block (an empty heading, list item or quote), so the last update renders the same as
   * the complete text. Do not use `createStreamingHtmlRenderer`: it caches the previous update.
   * A leading `---` is a thematic break here, not frontmatter.
   */
  reply: Object.freeze({ extensions: [streamingMarkdownExtension()], frontmatter: false, headingIds: false }),
  /** A decision or skill record: a finished file vc saved, read whole. */
  record: Object.freeze({ frontmatter: false, headingIds: false }),
  /** A Markdown file shown in the code preview: a leading `---` block is its frontmatter, kept raw. */
  file: Object.freeze({ frontmatter: true, headingIds: false }),
});
