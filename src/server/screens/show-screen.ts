import { randomUUID } from "node:crypto";
import type { CroppedDrawings, DrawingShape } from "./drawings.js";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { checkScreenResult } from "../session/caps.js";
import { followedRecommendation, VIA_VC_SHOW, writeDecisions } from "../decisions/decisions.js";
import { ContractRowSchema, CONTRACT_MAX_ROWS, GENERATED_SCREEN, submitContract, type ContractStore } from "../decisions/contract.js";
import type { ImageInput, ScreenCard, ScreenResult, ScreenStatus } from "../../shared/protocol.js";
import { carriedFields } from "../../shared/result-fields.js";
import type { SessionFiles } from "../session/session-files.js";
import { earlierVersion } from "../../shared/screen-versions.js";
import { MIX_WAIVED } from "../decisions/mix-gate.js";
import type { CancelReason, FoundScreens } from "./screen-log.js";

/** `images`: what the user pasted in the composer with Send; kept out of results.jsonl. */
export type ScreenOutcome = { status: "sent"; file: string; result: ScreenResult; images?: ImageInput[] } | { status: "superseded" | "cancelled"; file: string };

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
  /** The last result the user sent per screen file: a new version of that screen starts from it. */
  private results = new Map<string, ScreenResult>();
  /** Screens `vc show` sent, by id: kept until the session id is known, so their log line says so. */
  private via = new Map<string, "cli">();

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

  /** Id of the last screen shown under that file name, or null. */
  idOf(file: string): string | null {
    for (let i = this.shown.length - 1; i >= 0; i--) if (this.shown[i]!.file === file) return this.shown[i]!.id;
    return null;
  }

  /** HTML of any screen shown in this session, for the screen route. */
  html(id: string): string | null {
    const path = this.paths.get(id);
    return path ? readFileSync(path, "utf8") : null;
  }

  /**
   * Folder a screen's `files/<name>` reads from: the one its HTML is in. A screen brought back from
   * an earlier run keeps that run's folder, where its images are (each run numbers pasted images from 1).
   */
  filesDir(id: string): string | null {
    const path = this.paths.get(id);
    return path ? dirname(path) : null;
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

  /** `via: "cli"`: sent by `vc show` from a terminal; logged so, and never restored after a restart. */
  show(file: string, html: string, replaces?: string, opts: { via?: "cli" } = {}): Promise<ScreenOutcome> {
    const path = this.files.writeScreen(file, html);
    this.finish("superseded");
    const id = this.newId();
    this.paths.set(id, path);
    if (opts.via) this.via.set(id, opts.via);
    this.total += 1;
    const card: ScreenCard = { id, file, index: this.total, total: this.total, url: this.urlFor(id) };
    const earlier = earlierVersion(this.shown.map((s) => s.file), file, replaces);
    if (earlier) {
      card.replaces = earlier;
      const sent = this.results.get(earlier);
      if (sent) {
        const { choices, fields, ranks, sliders, comments } = sent;
        card.carry = { from: earlier, state: { choices, fields, ranks, sliders, comments, ...carriedFields(sent) } };
      }
    }
    this.shown.push(card);
    if (this.session) this.log(card);
    else this.unlogged.push(card);
    this.readHead(id);
    return new Promise((resolve) => {
      this.waiting = { card, resolve };
      this.events.onScreen(card);
    });
  }

  /** `images` must be checked already (checkImages). */
  submit(id: string, raw: unknown, images: ImageInput[] = []): { ok: true } | { ok: false; error: string } {
    if (!this.waiting || this.waiting.card.id !== id) return { ok: false, error: "that screen is no longer waiting" };
    const checked = checkScreenResult(raw);
    if (!checked.ok) return checked;
    const { file, replaces } = this.waiting.card;
    const v = checked.value;
    // The log line is written before the tool call resolves, so Claude never acts on a pick that is not on disk.
    this.files.writeResult({
      screen: file,
      // The mixed-pick gate follows versions through it (decisions/mix-gate.ts).
      ...(replaces ? { replaces } : {}),
      ...v,
      followedRecommendation: followedRecommendation(v.choices, v.recommended),
      head: this.heads.get(id) ?? null,
      ...(this.via.has(id) ? { via: VIA_VC_SHOW } : {}),
      timestamp: Date.now(),
    });
    try {
      writeDecisions(this.files.dir, this.files.inherited);
    } catch (e) {
      process.stderr.write(`vc: could not write decisions.md: ${(e as Error).message}\n`);
    }
    this.results.set(file, v);
    this.finish("sent", v, undefined, images);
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

  /** Cancels the screen only while `id` is the one waiting: a newer screen is left alone. */
  cancelIf(id: string, reason: CancelReason): boolean {
    return this.waiting?.card.id === id ? this.finish("cancelled", undefined, reason) : false;
  }

  private log(card: ScreenCard): void {
    const via = this.via.get(card.id);
    this.files.appendScreenLog({ t: "shown", id: card.id, file: card.file, path: this.paths.get(card.id)!, session: this.session!, at: Date.now(), ...(via ? { via } : {}) });
  }

  private finish(status: ScreenStatus, result?: ScreenResult, reason?: CancelReason, images: ImageInput[] = []): boolean {
    const w = this.waiting;
    if (!w) return false;
    this.waiting = null;
    if (this.restoredId === w.card.id) this.restoredId = null;
    this.files.appendScreenLog({ t: "closed", id: w.card.id, status, ...(reason ? { reason } : {}), at: Date.now() });
    w.resolve(status === "sent" ? { status, file: w.card.file, result: result!, ...(images.length ? { images } : {}) } : { status, file: w.card.file });
    this.events.onClosed(w.card.id, status);
    return true;
  }
}

const DESCRIPTION = [
  "Show an HTML screen in the user's browser pane and wait until they press Send.",
  "Pass a fragment (no <html>, no <script>, no onclick); the app wraps it in its frame.",
  "Mark inputs in the markup: data-choice (in .options/.cards, data-multiselect for many), form fields with name,",
  "data-rank lists of data-item rows, input[type=range] with name; any element is commentable.",
  "Mark parts of an option with data-part=\"<name>\" (the same names in every option) to let the user mix and match: take one part from another option.",
  "Returns {status, file, result:{choices, fields, ranks, sliders, comments[{selector, note, choice?, part?}], message, labels, recommended, mix?}}:",
  "labels maps the choice values the result names to their titles; recommended lists the values marked .recommended;",
  "mix maps a part name to the choice whose version of that part the user wants instead of their pick's; a comment's choice and part say which option and part it is on.",
  "status is superseded when you show another screen first, cancelled when the user leaves; never reuse a file name.",
  "A new version of a screen (replaces, or a -vN file name) starts from what the user sent on the earlier one:",
  "picks, fields and comments whose selector still matches come back, and kept comments return with carried: true.",
  "Keep ids and choice values stable between versions so they carry over.",
  "Add data-criteria=\"Effort, Clarity, Fit\" (and data-scale, default 5) to an .options container to let the user score each option;",
  "scores maps choice → criterion → score. verdict is defer (decide later) or delegate (someone else decides; the message says who) when the user did not decide.",
  "drawings are boxes the user dragged over an area ({x, y, w, h, width, note, elements, image}): each comes with a cropped image",
  "of that area after the JSON (the screen as you wrote it, without the user's picks), and elements names what the box covers.",
  "A drawing with kind: \"mark\" is pen strokes and arrows the user drew, with one note: its image shows the strokes painted on,",
  "and each of its arrows[{from, to, fromElement?, toElement?}] points from one element to another; read it as \"from X to Y\".",
  "pastedImages counts the images the user pasted with their message; they come last, after the drawings' crops.",
].join(" ");

const CONTRACT_DESCRIPTION = [
  "Turn an agreed mockup into a build contract the user checks row by row, and wait until they press Send.",
  "screen: the file name of a mockup you showed with show_screen. rows: one per element, region by region in screen order",
  `(at most ${CONTRACT_MAX_ROWS}): {id, region, label (exact text), look (dark/light, filled/outline, icon/text), content, lines, replaces, selector?}.`,
  "Returns {status, file, contract:{screen, state, rows[{id, label, agreed, note}]}, message}. state is agreed when every row is agreed;",
  "otherwise fix the rows with notes and submit again. vc tracks the contract: agreed, built, compared, approved.",
].join(" ");

const COMPARE_DESCRIPTION = [
  "Compare the running page you built against its agreed mockup, and wait for the user's verdict.",
  "screen: the mockup's file name. url: the page on this machine (http(s)://localhost, 127.0.0.1 or [::1] only), in the state the mockup shows.",
  "widths (default [1280], at most 3) and themes (light, dark; default light) choose the shots, 900 px tall.",
  "The first compare of an origin asks the user. vc screenshots both, diffs them, checks contract rows that have a selector, and shows",
  "a compare screen (side by side, onion skin, swipe, diff). Returns {status, file, approved, pairs[{width, theme, percent, grid}],",
  "rows[{id, ok, why}], message, choices}. approved is true only when the user picked Approve on that screen.",
].join(" ");

const SKIP_MIX_DESCRIPTION = [
  "Ask the user to let you build a mixed pick without showing the combined screen first.",
  "Use it only when an edit was denied because a mixed pick is waiting, and the user said they want to skip that screen",
  "(or a deferred pick blocks the build). screen: the mixed screen's file name. reason: one line on why, shown to the user.",
  "Returns {waived: true} when the user allowed it; edits then go through. {waived: false}: keep the gate and show the combined screen.",
].join(" ");

/** The waiver card's handler: the user's own approval card, then a `mix-waived` line on Allow. */
export async function skipCombinedMockup(
  deps: { files: SessionFiles; confirm: (tool: string, detail: string) => Promise<boolean> },
  input: { screen: string; reason: string },
): Promise<{ waived: boolean; message: string }> {
  const screen = input.screen.slice(0, 200);
  const reason = input.reason.replace(/\s+/g, " ").trim().slice(0, 500);
  const ok = await deps.confirm("Build without the combined mockup", `${screen}: ${reason || "no reason given"}`);
  if (!ok) return { waived: false, message: "The user wants the combined screen: show it as a new version of the mixed screen, then build." };
  deps.files.appendLog({ type: MIX_WAIVED, screen, reason, timestamp: Date.now() });
  return { waived: true, message: `The user let you build ${screen} without the combined screen.` };
}

export type ToolDeps = {
  contracts?: ContractStore;
  files?: SessionFiles;
  /** The app's own approval card (CardBroker.confirm): the waiver tool is left out without it. */
  confirm?: (tool: string, detail: string) => Promise<boolean>;
  /** compare_screen's handler; the tool is left out without it. */
  compare?: (input: unknown) => Promise<unknown>;
  /** Crops the boxes a user drew out of a screenshot of the screen; without it they come back as text only. */
  drawings?: (file: string, shapes: DrawingShape[]) => Promise<CroppedDrawings>;
};

/**
 * show_screen's tool result: the outcome as JSON, then one image per drawn box that could be cropped,
 * then the images the user pasted with Send.
 */
export async function screenToolContent(outcome: ScreenOutcome, drawings?: ToolDeps["drawings"]) {
  const text = (v: unknown) => ({ type: "text" as const, text: JSON.stringify(v) });
  if (outcome.status !== "sent") return [text(outcome)];
  const { images: pasted = [], ...sent } = outcome;
  const pastedBlocks = pasted.map((i) => ({ type: "image" as const, data: i.data, mimeType: i.mimeType }));
  const base = { ...sent, ...(pasted.length ? { pastedImages: pasted.length } : {}) };
  const shapes = sent.result.drawings;
  if (!shapes?.length) return [text(base), ...pastedBlocks];
  // Pen strokes reach Claude as the painted crop only; their point lists would only cost tokens.
  const withoutStrokes = (list: DrawingShape[]) => list.map(({ strokes: _strokes, ...d }) => d);
  if (!drawings) return [text({ ...base, result: { ...sent.result, drawings: withoutStrokes(shapes) } }), ...pastedBlocks];
  const c = await drawings(sent.file, shapes).catch((e: Error) => ({ drawings: shapes, images: [] as string[], error: e.message }));
  const body = { ...base, result: { ...sent.result, drawings: withoutStrokes(c.drawings) }, ...(c.error ? { drawingImages: `not made: ${c.error}` } : {}) };
  return [text(body), ...c.images.map((data) => ({ type: "image" as const, data, mimeType: "image/png" })), ...pastedBlocks];
}

export function showScreenServer(broker: ScreenBroker, deps: ToolDeps = {}): McpSdkServerConfigWithInstance {
  const { contracts, files, compare, drawings, confirm } = deps;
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
          replaces: z
            .string()
            .optional()
            .describe('File name of the earlier screen this is a new version of, e.g. "layout.html"; a "-vN" name finds it on its own'),
        },
        async ({ file, html, replaces }) => {
          try {
            if (GENERATED_SCREEN.test(file)) throw new Error(`file names starting with contract- or compare- are vc's own; use another name than "${file}"`);
            const outcome = await broker.show(file, html, replaces);
            return { content: await screenToolContent(outcome, drawings) };
          } catch (e) {
            return { content: [{ type: "text", text: (e as Error).message }], isError: true };
          }
        },
      ),
      ...(contracts && files
        ? [
            tool(
              "submit_contract",
              CONTRACT_DESCRIPTION,
              {
                screen: z.string().describe('The mockup\'s file name, e.g. "layout-v2.html"'),
                rows: z.array(ContractRowSchema).describe("One row per element of the mockup"),
              },
              async (input) => {
                try {
                  const result = await submitContract(broker, contracts, files, input);
                  return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
                } catch (e) {
                  return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
                }
              },
            ),
          ]
        : []),
      ...(compare
        ? [
            tool(
              "compare_screen",
              COMPARE_DESCRIPTION,
              {
                screen: z.string().describe("The agreed mockup's file name"),
                url: z.string().describe("The running page, e.g. http://localhost:5173/settings"),
                widths: z.array(z.number()).optional().describe("Viewport widths in px; default [1280]"),
                themes: z.array(z.enum(["light", "dark"])).optional().describe("Default [\"light\"]"),
              },
              async (input) => {
                try {
                  return { content: [{ type: "text" as const, text: JSON.stringify(await compare(input)) }] };
                } catch (e) {
                  return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
                }
              },
            ),
          ]
        : []),
      ...(files && confirm
        ? [
            tool(
              "skip_combined_mockup",
              SKIP_MIX_DESCRIPTION,
              {
                screen: z.string().describe("The mixed screen's file name, e.g. \"layout.html\""),
                reason: z.string().describe("One line on why the build skips the combined screen"),
              },
              async (input) => {
                try {
                  return { content: [{ type: "text" as const, text: JSON.stringify(await skipCombinedMockup({ files, confirm }, input)) }] };
                } catch (e) {
                  return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
                }
              },
            ),
          ]
        : []),
    ],
  });
}
