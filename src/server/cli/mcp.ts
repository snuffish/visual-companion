import { randomUUID } from "node:crypto";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { SessionFiles } from "../session/session-files.js";
import { cardDocument, readCardParts } from "../mcp/card-document.js";
import { createMcpServer } from "../mcp/mcp-server.js";

/**
 * `vc mcp`: vc's cards as an MCP Apps server over stdio, for hosts such as Claude desktop and VS Code.
 * The host starts it as the user: no port, no token. It writes into `<root>/.visual-companion/mcp-<id>/`,
 * beside vc's own sessions. stdout carries the protocol only; notes go to stderr.
 */
export async function runMcp(opts: {
  root: string;
  runtimeDist: string;
  head: () => Promise<string | null>;
  pluginDir: string;
  why: (input: { path: string; line?: number }) => Promise<unknown>;
}): Promise<void> {
  const id = randomUUID();
  const files = new SessionFiles(opts.root, `mcp-${id}`);
  // Groups this run's lines in `vc decisions --all`; no Claude session vc knows of stands behind them.
  files.session = `mcp-${id}`;
  let html: string | null = null;
  const server = createMcpServer({
    files,
    // Read once, on the first card: a host that never shows one never needs the build.
    cardHtml: () => (html ??= cardDocument(readCardParts(opts.runtimeDist))),
    head: opts.head,
    pluginDir: opts.pluginDir,
    why: opts.why,
  });
  await server.connect(new StdioServerTransport());
  process.stderr.write(`vc mcp: ready; cards are logged in ${files.dir}\n`);
}
