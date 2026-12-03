import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { checkScreenResult } from "./caps.js";
import type { ScreenCard, ScreenResult, ScreenStatus } from "./protocol.js";
import type { SessionFiles } from "./session-files.js";

export type ScreenOutcome = { status: "sent"; file: string; result: ScreenResult } | { status: "superseded" | "cancelled"; file: string };

export type ScreenEvents = { onScreen: (card: ScreenCard) => void; onClosed: (id: string, status: ScreenStatus) => void };

type Waiting = { card: ScreenCard; resolve: (o: ScreenOutcome) => void };

/**
 * One screen at a time. `show` blocks until Send; a second `show` supersedes the first,
 * and Back to CLI or a lost browser cancels it.
 */
export class ScreenBroker {
  private waiting: Waiting | null = null;
  private paths = new Map<string, string>();
  private total = 0;
  /** Every screen shown, oldest first: the pane can step back through them. */
  private shown: ScreenCard[] = [];

  constructor(
    private files: SessionFiles,
    private events: ScreenEvents,
    private urlFor: (id: string) => string,
    private newId: () => string = randomUUID,
  ) {}

  current(): ScreenCard | null {
    return this.waiting?.card ?? null;
  }

  history(): ScreenCard[] {
    return [...this.shown];
  }

  /** HTML of any screen shown in this session, for the screen route. */
  html(id: string): string | null {
    const path = this.paths.get(id);
    return path ? readFileSync(path, "utf8") : null;
  }

  show(file: string, html: string): Promise<ScreenOutcome> {
    const path = this.files.writeScreen(file, html);
    this.finish("superseded");
    const id = this.newId();
    this.paths.set(id, path);
    this.total += 1;
    const card: ScreenCard = { id, file, index: this.total, total: this.total, url: this.urlFor(id) };
    this.shown.push(card);
    return new Promise((resolve) => {
      this.waiting = { card, resolve };
      this.events.onScreen(card);
    });
  }

  submit(id: string, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.waiting || this.waiting.card.id !== id) return { ok: false, error: "that screen is no longer waiting" };
    const checked = checkScreenResult(raw);
    if (!checked.ok) return checked;
    const { file } = this.waiting.card;
    this.files.writeResult({ screen: file, ...checked.value, timestamp: Date.now() });
    this.finish("sent", checked.value);
    return { ok: true };
  }

  /** Click path for the current screen, appended to `events`. */
  event(id: string, event: unknown): boolean {
    if (!this.waiting || this.waiting.card.id !== id) return false;
    const line = JSON.stringify(event);
    if (line === undefined || line.length > 2000) return false;
    this.files.appendEvent({ screen: this.waiting.card.file, event, timestamp: Date.now() });
    return true;
  }

  cancel(): boolean {
    return this.finish("cancelled");
  }

  private finish(status: ScreenStatus, result?: ScreenResult): boolean {
    const w = this.waiting;
    if (!w) return false;
    this.waiting = null;
    w.resolve(status === "sent" ? { status, file: w.card.file, result: result! } : { status, file: w.card.file });
    this.events.onClosed(w.card.id, status);
    return true;
  }
}

const DESCRIPTION = [
  "Show an HTML screen in the user's browser pane and wait until they press Send.",
  "Pass a fragment (no <html>, no <script>, no onclick); the app wraps it in its frame.",
  "Mark inputs in the markup: data-choice (in .options/.cards, data-multiselect for many), form fields with name,",
  "data-rank lists of data-item rows, input[type=range] with name; any element is commentable.",
  "Returns {status, file, result:{choices, fields, ranks, sliders, comments[{selector, note}], message}}.",
  "status is superseded when you show another screen first, cancelled when the user leaves; never reuse a file name.",
].join(" ");

export function showScreenServer(broker: ScreenBroker): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "vc",
    version: "0.1.0",
    tools: [
      tool(
        "show_screen",
        DESCRIPTION,
        {
          file: z.string().describe('New file name for this screen, e.g. "layout-v2.html"'),
          html: z.string().describe("HTML fragment for the screen"),
        },
        async ({ file, html }) => {
          try {
            const outcome = await broker.show(file, html);
            return { content: [{ type: "text", text: JSON.stringify(outcome) }] };
          } catch (e) {
            return { content: [{ type: "text", text: (e as Error).message }], isError: true };
          }
        },
      ),
    ],
  });
}
