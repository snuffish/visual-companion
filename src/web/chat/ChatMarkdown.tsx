import { memo } from "react";
import { Markdown } from "@tanstack/markdown/react";
import { CONTENT_PROFILES } from "../../shared/markdown/profiles";
import { CodeBlock, ExternalLink } from "./CodeBlock";

const components = { a: ExternalLink, pre: CodeBlock };

/**
 * Claude's text (`reply`, the default: it may still be streaming) or a saved record (`record`) as
 * Markdown, with the profile's safe defaults: raw HTML escaped, executable URLs dropped, no heading ids.
 * Each render parses the whole source; nothing is kept between updates.
 */
export const ChatMarkdown = memo(function ChatMarkdown({ source, profile = "reply" }: { source: string; profile?: "reply" | "record" }) {
  return (
    <Markdown {...CONTENT_PROFILES[profile]} components={components}>
      {source}
    </Markdown>
  );
});
