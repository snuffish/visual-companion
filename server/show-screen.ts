import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { checkScreenResult } from "./caps.js";
import { followedRecommendation, writeDecisions } from "./decisions.js";
import type { ScreenCard, ScreenResult, ScreenStatus } from "./protocol.js";
import type { SessionFiles } from "./session-files.js";
import type { CancelReason, FoundScreens } from "./screen-log.js";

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
  /** Claude Code session the screens belong to; null until the agent reports it. */
  private session: string | null = null;
  /** Shown before the session id was known: logged once it is. */
  private unlogged: ScreenCard[] = [];
  /** A screen brought back after a restart: no tool call waits for it. */
  private restoredId: string | null = null;
  /** The commit HEAD was at when each screen was shown; read once, so Send stays synchronous. */
  private heads = new Map<string, string | null>();

  constructor(
    private files: SessionFiles,
    private events: ScreenEvents,
    private urlFor: (id: string) => string,
    private newId: () => string = randomUUID,
    /** The agent's HEAD commit, or null outside a git checkout. */
    private head: () => Promise<string | null> = async () => null,
  ) {}

  /** Starts reading HEAD for a screen; a pick sent before the read finishes logs `head: null`. */
  private readHead(id: string): void {
    this.head().then(
      (sha) => this.heads.set(id, sha),
      () => this.heads.set(id, null),
    );
  }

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

  /** The agent's session id: screens shown so far are logged under it. */
  setSession(id: string | null): void {
    this.session = id;
    if (!id) return;
    for (const card of this.unlogged.splice(0)) this.log(card);
  }

  isRestored(id: string): boolean {
    return this.restoredId !== null && this.restoredId === id && this.waiting?.card.id === id;
  }

  /**
   * Replaces the pane's screens with ones found from an earlier run. If the last was still waiting,
   * it waits again; `onAnswer` gets its outcome, since the show_screen call that made it is gone.
   */
  restore(found: FoundScreens, onAnswer: (o: ScreenOutcome) => void): void {
    this.finish("superseded");
    this.shown = [];
    this.unlogged = [];
    this.total = 0;
    for (const { file, path } of found.screens) {
      const id = this.newId();
      this.paths.set(id, path);
      this.total += 1;
      const card: ScreenCard = { id, file, index: this.total, total: found.screens.length, url: this.urlFor(id) };
      this.shown.push(card);
      if (this.session) this.log(card);
      else this.unlogged.push(card);
    }
    const last = this.shown[this.shown.length - 1];
    if (found.pending && last) {
      this.waiting = { card: last, resolve: onAnswer };
      this.restoredId = last.id;
      this.readHead(last.id);
    }
  }

  show(file: string, html: string): Promise<ScreenOutcome> {
    const path = this.files.writeScreen(file, html);
    this.finish("superseded");
    const id = this.newId();
    this.paths.set(id, path);
    this.total += 1;
    const card: ScreenCard = { id, file, index: this.total, total: this.total, url: this.urlFor(id) };
    this.shown.push(card);
    if (this.session) this.log(card);
    else this.unlogged.push(card);
    this.readHead(id);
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
    const v = checked.value;
    // The log line is written before the tool call resolves, so Claude never acts on a pick that is not on disk.
    this.files.writeResult({
      screen: file,
      ...v,
      followedRecommendation: followedRecommendation(v.choices, v.recommended),
      head: this.heads.get(id) ?? null,
      timestamp: Date.now(),
    });
    try {
      writeDecisions(this.files.dir);
    } catch (e) {
      process.stderr.write(`vc: could not write decisions.md: ${(e as Error).message}\n`);
    }
    this.finish("sent", v);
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

  cancel(reason: CancelReason): boolean {
    return this.finish("cancelled", undefined, reason);
  }

  private log(card: ScreenCard): void {
    this.files.appendScreenLog({ t: "shown", id: card.id, file: card.file, path: this.paths.get(card.id)!, session: this.session!, at: Date.now() });
  }

  private finish(status: ScreenStatus, result?: ScreenResult, reason?: CancelReason): boolean {
    const w = this.waiting;
    if (!w) return false;
    this.waiting = null;
    if (this.restoredId === w.card.id) this.restoredId = null;
    this.files.appendScreenLog({ t: "closed", id: w.card.id, status, ...(reason ? { reason } : {}), at: Date.now() });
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
  "Returns {status, file, result:{choices, fields, ranks, sliders, comments[{selector, note}], message, labels, recommended}}:",
  "labels maps picked and recommended choice values to their titles; recommended lists the values marked .recommended.",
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
