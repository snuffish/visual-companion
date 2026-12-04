import { memo, type AnchorHTMLAttributes } from "react";
import { streamingMarkdownExtension } from "@tanstack/markdown/extensions/streaming";
import { Markdown } from "@tanstack/markdown/react";

// Claude's replies are untrusted: raw HTML stays escaped (the default) and executable URLs are dropped.
// The streaming extension hides half-written trailing blocks while a reply is still arriving.
const extensions = [streamingMarkdownExtension()];

/** Links open outside the app, never in place of it. */
function ExternalLink(props: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...props} target="_blank" rel="noreferrer noopener" />;
}

const components = { a: ExternalLink };

/** One assistant text part as Markdown. Frontmatter and heading ids are off for AI output. */
export const ChatMarkdown = memo(function ChatMarkdown({ source }: { source: string }) {
  return (
    <Markdown extensions={extensions} frontmatter={false} headingIds={false} components={components}>
      {source}
    </Markdown>
  );
});
