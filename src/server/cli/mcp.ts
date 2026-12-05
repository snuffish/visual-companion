import { randomUUID } from "node:crypto";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { SessionFiles } from "../session/session-files.js";
import { cardDocument, readCardParts } from "../mcp/card-document.js";
import { runShow } from "./show.js";
import { createMcpServer, type InboxFn } from "../mcp/mcp-server.js";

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
  /** Copies cards into the inbox of the vc running for the project (E2.4); null with `--no-inbox`. */
  inbox: InboxFn | null;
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
    ...(opts.inbox ? { inbox: opts.inbox } : {}),
  });
  await server.connect(new StdioServerTransport());
  process.stderr.write(`vc mcp: ready; cards are logged in ${files.dir}\n`);
}

/**
 * The inbox of the vc running for the project, through `vc show`'s route: the card waits there beside
 * vc's own screens, and an answer there comes back as `vc show`'s JSON. No vc, or more than one: null,
 * and the card is only in the host. Aborting withdraws the card from vc.
 */
export function vcInbox(root: string, repo: string | null): InboxFn {
  return async (path, signal) => {
    const quiet = (line: string) => {
      // The usual case, nothing to report: no vc runs for this project.
      if (!/No vc is running|Waiting for an answer/.test(line)) process.stderr.write(`vc mcp: ${line.replace(/^vc: /, "")}\n`);
    };
    const out = await runShow({ file: path, port: null, timeoutSec: null }, { root, repo, signal, log: quiet });
    if (!out.stdout.trim()) return null;
    try {
      return JSON.parse(out.stdout) as { status?: string; result?: unknown };
    } catch {
      return null;
    }
  };
}
