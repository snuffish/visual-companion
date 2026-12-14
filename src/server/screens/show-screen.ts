import { randomUUID } from "node:crypto";
import type { CroppedDrawings, DrawingShape } from "./drawings.js";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { checkScreenResult } from "../session/caps.js";
import { followedRecommendation, VIA_VC_SHOW, writeDecisions } from "../decisions/decisions.js";
import { readSkillRecord, saveSkillRecord } from "../decisions/skill-records.js";
import { ContractRowSchema, CONTRACT_MAX_ROWS, GENERATED_SCREEN, submitContract, type ContractStore } from "../decisions/contract.js";
import { CAPS, OUTCOME_CHOICE_LEN, OUTCOME_CHOICES, type Asker, type ImageInput, type ScreenCard, type ScreenCardOutcome, type ScreenResult, type ScreenStatus } from "../../shared/protocol.js";
import { carriedFields, lowestConfidence, type Confidence } from "../../shared/result-fields.js";
import type { SessionFiles } from "../session/session-files.js";
import { earlierVersion } from "../../shared/screen-versions.js";
import { MIX_WAIVED } from "../decisions/mix-gate.js";
import type { CancelReason, FoundScreens } from "./screen-log.js";
import { callToolUseId } from "../agent/askers.js";
import type { SurfaceController } from "../surfaces/surface-controller.js";

/** `images`: what the user pasted in the composer with Send; kept out of results.jsonl. */
/** `combined`: where the combined markup of a mixed pick the user looked at combined was saved. */
export type ScreenOutcome =
  | { status: "sent"; file: string; result: ScreenResult; images?: ImageInput[]; combined?: string }
  | { status: "superseded" | "cancelled"; file: string }
  /** `wait: false`: the screen is up and Claude goes on; the user's Send arrives later as a message. */
  | { status: "shown"; file: string };

/** What a show that waits resolves with: never `shown`. */
export type BlockingOutcome = Exclude<ScreenOutcome, { status: "shown" }>;

/** `layout-v2.html` → `layout-v2-combined.html`: the combined view of a mixed pick on that screen. */
export const combinedName = (file: string) => file.replace(/\.html$/, "") + "-combined.html";

export type ScreenEvents = { onScreen: (card: ScreenCard) => void; onClosed: (id: string, status: ScreenStatus, outcome: ScreenCardOutcome) => void };

/** The card's outcome: the picks capped, since a screen chooses its choice values and `hello` replays every card. */
export function cardOutcome(status: ScreenStatus, result?: ScreenResult): ScreenCardOutcome {
  if (status !== "sent" || !result) return { status, choices: [], commentCount: 0 };
  const choices = result.choices.slice(0, OUTCOME_CHOICES).map((c) => String(c).slice(0, OUTCOME_CHOICE_LEN));
  return { status, choices, commentCount: result.comments.length };
}

/** A screen waiting for the user. `detached`: no tool call waits for it (`wait: false`, or brought back after a restart). */
type OpenScreen = { card: ScreenCard; resolve: (o: BlockingOutcome) => void; detached: boolean };

/**
 * The lowest `data-confidence` a screen's HTML puts on a recommendation: on a `.recommended` tag or on
 * a `[data-choice]` element. A small parse of start tags, so the inbox can sort before the screen loads;
 * the runtime reads the same markup from the DOM for the result.
 */
export function screenConfidence(html: string): Confidence | undefined {
  const levels: string[] = [];
  for (const m of html.matchAll(/<[a-zA-Z][^>]*\bdata-confidence\s*=\s*["']?(high|medium|low)\b[^>]*>/gi)) {
    const tag = m[0];
    if (/\bdata-choice\b/i.test(tag) || /\bclass\s*=\s*["'][^"']*\brecommended\b/i.test(tag)) levels.push(m[1]!.toLowerCase());
  }
  return lowestConfidence(levels);
}

/** Main's screens when no asker is named. */
export const MAIN_ASKER: Asker = { kind: "main" };

/** One open screen per asker: main, each subagent, and `vc show`. */
export const askerKey = (a: Asker) => (a.kind === "subagent" ? `subagent:${a.id ?? ""}` : a.kind);

/** What `show` may be told about a screen. */
/** `onOpen`: called with the card once it is open, before the promise settles. */
export type ShowOpts = { via?: "cli"; wait?: boolean; asker?: Asker; onOpen?: (card: ScreenCard) => void };

/**
 * The screens waiting for the user, any number of askers at once (the inbox). `show` blocks until
 * Send; a second `show` from the same asker supersedes that asker's open screen and no other.
 * Back to CLI or a lost browser cancels them all.
 */
export class ScreenBroker {
  private open = new Map<string, OpenScreen>();
  private paths = new Map<string, string>();
  private total = 0;
  /** Every screen shown, oldest first: the pane can step back through them. */
  private shown: ScreenCard[] = [];
  /** Claude Code session the screens belong to; null until the agent reports it. */
  private session: string | null = null;
  /** Shown before the session id was known: logged once it is. */
  private unlogged: ScreenCard[] = [];
  /** Gets the outcome of a screen shown with `wait: false`; the Hub turns a sent one into a message. */
  onDetachedAnswer: (o: BlockingOutcome) => void = () => {};
  /** The commit HEAD was at when each screen was shown; read once, so Send stays synchronous. */
  private heads = new Map<string, string | null>();
  /** The last result the user sent per screen file: a new version of that screen starts from it. */
  private results = new Map<string, ScreenResult>();
  /** Screens `vc show` sent, by id: kept until the session id is known, so their log line says so. */
  private via = new Map<string, "cli">();
  /** Screens brought back after a restart that no longer wait: logged as done, so a later restart leaves them closed. */
  private done = new Set<string>();

  constructor(
    private files: SessionFiles,
    private events: ScreenEvents,
    private urlFor: (id: string) => string,
    private newId: () => string = randomUUID,
    /** The agent's HEAD commit, or null outside a git checkout. */
    private head: () => Promise<string | null> = async () => null,
    private now: () => number = Date.now,
  ) {}

  /** Starts reading HEAD for a screen; a pick sent before the read finishes logs `head: null`. */
  private readHead(id: string): void {
    this.head().then(
      (sha) => this.heads.set(id, sha),
      () => this.heads.set(id, null),
    );
  }

  /** Every screen waiting for the user, oldest first. */
  openScreens(): ScreenCard[] {
    return [...this.open.values()].map((o) => o.card);
  }

  /** The newest screen waiting for the user, or null. */
  current(): ScreenCard | null {
    const all = this.openScreens();
    return all[all.length - 1] ?? null;
  }

  /** True while `id` waits for the user. */
  isOpen(id: string): boolean {
    return this.open.has(id);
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
    if (!path) return null;
    // Gone from disk (artifact cleanup, an rm in a terminal): the frame gets a 404, vc keeps running.
    try {
      return readFileSync(path, "utf8");
    } catch {
      return null;
    }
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

  /** True while `id` is open and its answer goes to Claude as a message, not as a tool result. */
  isRestored(id: string): boolean {
    return this.open.get(id)?.detached === true;
  }

  /**
   * Replaces the pane's screens with ones found from an earlier run. If the last was still waiting,
   * it waits again; `onAnswer` gets its outcome, since the show_screen call that made it is gone.
   */
  restore(found: FoundScreens, onAnswer: (o: BlockingOutcome) => void): void {
    for (const id of [...this.open.keys()]) this.finish(id, "superseded");
    this.shown = [];
    this.unlogged = [];
    this.total = 0;
    for (const { file, path, waiting, at } of found.screens) {
      const id = this.newId();
      this.paths.set(id, path);
      this.total += 1;
      let card: ScreenCard = { id, file, index: this.total, total: found.screens.length, url: this.urlFor(id) };
      // Every screen that still waited waits again, as main's: its answer goes to Claude as a message.
      if (waiting) {
        const confidence = screenConfidence(this.html(id) ?? "");
        card = { ...card, asker: MAIN_ASKER, openedAt: at ?? this.now(), ...(confidence ? { confidence } : {}) };
        this.open.set(id, { card, resolve: onAnswer, detached: true });
        this.readHead(id);
      } else this.done.add(id);
      this.shown.push(card);
      if (this.session) this.log(card);
      else this.unlogged.push(card);
    }
  }

  /**
   * `via: "cli"`: sent by `vc show` from a terminal; logged so, and never restored after a restart.
   * `wait: false`: resolves at once with `shown`; the screen stays open and its answer goes to
   * `onDetachedAnswer`. `asker` (default main): the screen supersedes only that asker's open screen.
   * Throws when CAPS.openScreens other screens already wait.
   */
  show(file: string, html: string, replaces?: string, opts?: Omit<ShowOpts, "wait"> & { wait?: true }): Promise<BlockingOutcome>;
  show(file: string, html: string, replaces: string | undefined, opts: ShowOpts & { wait: boolean }): Promise<ScreenOutcome>;
  show(file: string, html: string, replaces?: string, opts: ShowOpts = {}): Promise<ScreenOutcome> {
    const asker = opts.asker ?? (opts.via === "cli" ? { kind: "cli" as const } : MAIN_ASKER);
    const key = askerKey(asker);
    const own = [...this.open.values()].filter((o) => askerKey(o.card.asker ?? MAIN_ASKER) === key);
    if (this.open.size - own.length >= CAPS.openScreens) {
      throw new Error(`${CAPS.openScreens} screens wait for the user; wait for an answer before showing more`);
    }
    const path = this.files.writeScreen(file, html);
    for (const o of own) this.finish(o.card.id, "superseded");
    const id = this.newId();
    this.paths.set(id, path);
    if (opts.via) this.via.set(id, opts.via);
    this.total += 1;
    const confidence = screenConfidence(html);
    const card: ScreenCard = { id, file, index: this.total, total: this.total, url: this.urlFor(id), asker, openedAt: this.now(), ...(confidence ? { confidence } : {}) };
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
    if (opts.wait === false) {
      this.open.set(id, { card, resolve: (o) => this.onDetachedAnswer(o), detached: true });
      opts.onOpen?.(card);
      this.events.onScreen(card);
      return Promise.resolve({ status: "shown", file });
    }
    return new Promise((resolve) => {
      this.open.set(id, { card, resolve, detached: false });
      opts.onOpen?.(card);
      this.events.onScreen(card);
    });
  }

  /**
   * Replaces the open screen `file` in place: the same card, a new revision, picks kept by the pane.
   * No new version and no carry-over; the HTML file is rewritten. Only a screen that is open.
   */
  update(file: string, html: string): { ok: true; card: ScreenCard } | { ok: false; error: string } {
    const w = [...this.open.values()].reverse().find((o) => o.card.file === file);
    if (!w) {
      const names = this.openScreens().map((c) => c.file);
      return { ok: false, error: names.length ? `${file} is not an open screen; open: ${names.join(", ")}` : "no screen is open; show one first" };
    }
    const path = this.paths.get(w.card.id);
    if (!path) return { ok: false, error: `${file} has no file to update` };
    writeFileSync(path, html, { mode: 0o600 });
    const { confidence: _old, ...rest } = w.card;
    const confidence = screenConfidence(html);
    w.card = { ...rest, rev: (w.card.rev ?? 0) + 1, ...(confidence ? { confidence } : {}) };
    const i = this.shown.findIndex((c) => c.id === w.card.id);
    if (i >= 0) this.shown[i] = w.card;
    this.events.onScreen(w.card);
    return { ok: true, card: w.card };
  }

  /**
   * `images` must be checked already (checkImages). `combined`: the screen's markup with the mixed
   * parts swapped in, saved beside the screen when the result says the user looked at it (`mixSeen`).
   */
  submit(id: string, raw: unknown, images: ImageInput[] = [], combined?: unknown): { ok: true } | { ok: false; error: string } {
    const w = this.open.get(id);
    if (!w) return { ok: false, error: "that screen is no longer waiting" };
    const checked = checkScreenResult(raw);
    if (!checked.ok) return checked;
    const { file, replaces } = w.card;
    const v = checked.value;
    if (combined !== undefined && (typeof combined !== "string" || combined.length > CAPS.combinedHtml)) return { ok: false, error: "the combined screen is too large" };
    const combinedPath = v.mixSeen && typeof combined === "string" ? this.saveCombined(file, combined) : null;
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
    this.finish(id, "sent", v, undefined, images, combinedPath);
    return { ok: true };
  }

  /** Writes `<screen>-combined.html` beside the screens; null when it cannot (the user still saw it). */
  private saveCombined(file: string, html: string): string | null {
    try {
      return this.files.writeScreen(combinedName(file), html);
    } catch (e) {
      process.stderr.write(`vc: could not save the combined screen for ${file}: ${(e as Error).message}\n`);
      return null;
    }
  }

  /** Click path for an open screen, appended to `events`. */
  event(id: string, event: unknown): boolean {
    const w = this.open.get(id);
    if (!w) return false;
    const line = JSON.stringify(event);
    if (line === undefined || line.length > 2000) return false;
    this.files.appendEvent({ screen: w.card.file, event, timestamp: Date.now() });
    return true;
  }

  /**
   * Cancels open screens; returns how many. `keepDetached`: leave a screen no tool call waits for
   * (Stop ends a turn, not a board shown with wait: false). `only`: just the screens of these askers.
   */
  cancel(reason: CancelReason, opts: { keepDetached?: boolean; only?: (a: Asker) => boolean } = {}): number {
    let n = 0;
    for (const o of [...this.open.values()]) {
      if (opts.keepDetached && o.detached) continue;
      if (opts.only && !opts.only(o.card.asker ?? MAIN_ASKER)) continue;
      if (this.finish(o.card.id, "cancelled", undefined, reason)) n++;
    }
    return n;
  }

  /** Cancels `id` only while it is open: a newer screen is left alone. */
  cancelIf(id: string, reason: CancelReason): boolean {
    return this.open.has(id) ? this.finish(id, "cancelled", undefined, reason) : false;
  }

  private log(card: ScreenCard): void {
    const via = this.via.get(card.id);
    const subagent = card.asker?.kind === "subagent";
    this.files.appendScreenLog({ t: "shown", id: card.id, file: card.file, path: this.paths.get(card.id)!, session: this.session!, at: Date.now(), ...(via ? { via } : {}), ...(subagent ? { asker: "subagent" as const } : {}), ...(this.done.has(card.id) ? { done: true as const } : {}) });
  }

  private finish(id: string, status: ScreenStatus, result?: ScreenResult, reason?: CancelReason, images: ImageInput[] = [], combined: string | null = null): boolean {
    const w = this.open.get(id);
    if (!w) return false;
    this.open.delete(id);
    this.files.appendScreenLog({ t: "closed", id, status, ...(reason ? { reason } : {}), at: Date.now() });
    w.resolve(status === "sent" ? { status, file: w.card.file, result: result!, ...(images.length ? { images } : {}), ...(combined ? { combined } : {}) } : { status, file: w.card.file });
    const outcome = cardOutcome(status, result);
    // A copy, as update() does: history() (and so hello) then carries the outcome.
    const i = this.shown.findIndex((c) => c.id === id);
    if (i >= 0) this.shown[i] = { ...this.shown[i]!, outcome };
    this.events.onClosed(id, status, outcome);
    return true;
  }
}

// What the tools return and how to mark up a screen is documented once, in src/server/agent/prompt.md
// (appended to the system prompt of every session that has these tools). The descriptions say what
// each tool does and point there.
const SEE_PROMPT = "The result fields are described in the Visual Companion system prompt";

const DESCRIPTION = [
  "Show an HTML screen in the user's browser pane and wait until they press Send.",
  "Pass a fragment (no <html>, no <script>, no onclick); the app wraps it in its frame. Never reuse a file name.",
  "A new version of a screen (replaces, or a -vN file name) starts from what the user sent on the earlier one.",
  `${SEE_PROMPT}, section show_screen, with the markup (data-choice, data-part, data-criteria, ranks, sliders).`,
].join(" ");

const UPDATE_DESCRIPTION = [
  "Replace the screen that is open in the pane with new HTML, in place: the user's picks, fields and comments stay,",
  "and it is not a new version. Use it to keep a screen shown with wait: false current (a progress board, a live checklist).",
  `file: the open screen's file name. Returns {status: "updated", file, rev}. ${SEE_PROMPT}, section show_screen.`,
].join(" ");

const CONTRACT_DESCRIPTION = [
  "Turn an agreed mockup into a build contract the user checks row by row, and wait until they press Send.",
  `screen: the file name of a mockup you showed with show_screen; rows: one per element (at most ${CONTRACT_MAX_ROWS}).`,
  `Submit again until state is agreed. ${SEE_PROMPT}, section Mockups that will be built.`,
].join(" ");

const COMPARE_DESCRIPTION = [
  "Compare the running page you built against its agreed mockup, and wait for the user's verdict.",
  "screen: the mockup's file name; url: the page on this machine (http(s)://localhost, 127.0.0.1 or [::1] only).",
  `The phase is done only when the result says approved: true. ${SEE_PROMPT}, section Compare.`,
].join(" ");

const WHY_DESCRIPTION = [
  "Read-only: the active decision records (docs/decisions/*.json) that own a file, newest first, with what the user picked,",
  "the recommendation, scores, comments, the mockup copy and the contract rows that show up in the file.",
  "With line: only records whose build wrote that line. Call it before you change a file a record may own.",
  `${SEE_PROMPT}, section Decision records.`,
].join(" ");

const SKIP_MIX_DESCRIPTION = [
  "Ask the user to let you build a mixed pick without showing the combined screen first.",
  "Use it only when an edit was denied because a mixed pick is waiting and the user said they want to skip that screen",
  "(or a deferred pick blocks the build). screen: the mixed screen's file name; reason: one line, shown to the user.",
  "Returns {waived: true} when the user allowed it; edits then go through. {waived: false}: show the combined screen.",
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

const SAVE_SKILL_RECORD_DESCRIPTION = [
  "Save a vc skill's record: a Markdown note of what was asked, decided and left open, for the user and for a later run of the skill.",
  "Writes <skill>-<slug>.md beside decisions.md in the session folder; a later call for the same skill and slug replaces it.",
  "skill and slug: 1 to 40 of a-z, 0-9 and -. markdown: at most 64 KB. Returns {status: \"saved\" | \"replaced\", file}.",
].join(" ");

const READ_SKILL_RECORD_DESCRIPTION = [
  "Read the latest record a vc skill saved for this skill and slug, in this session or a session it continues.",
  "Returns {found: true, file, saved, head, markdown} or {found: false}.",
].join(" ");

const OPEN_LIVE_DESCRIPTION = [
  "Open a page of the app on this machine in the user's Live pane, where they use it and leave notes on it.",
  "url: http(s)://localhost, 127.0.0.1 or [::1] only. Returns at once with {status: \"opened\"}; the first open of an origin asks the user.",
  `${SEE_PROMPT}, section Live pane.`,
].join(" ");

export type ToolDeps = {
  /** open_live's handler; the tool is left out without it. */
  openLive?: (url: string) => Promise<unknown>;
  contracts?: ContractStore;
  files?: SessionFiles;
  /** The app's own approval card (CardBroker.confirm): the waiver tool is left out without it. */
  confirm?: (tool: string, detail: string) => Promise<boolean>;
  /** compare_screen's handler; the tool is left out without it. */
  compare?: (input: unknown, asker?: Asker) => Promise<unknown>;
  /**
   * Who made a tool call, from the `claudecode/toolUseId` the CLI puts on it (D0): main, or the
   * subagent the stream or canUseTool tied that call to. Without it every screen is main's.
   */
  askerFor?: (toolUseId: string | undefined) => Promise<Asker>;
  /** Crops the boxes a user drew out of a screenshot of the screen; without it they come back as text only. */
  drawings?: (file: string, shapes: DrawingShape[]) => Promise<CroppedDrawings>;
  /** HEAD of the session's folder: a contract keeps the commit it was agreed at. */
  head?: () => Promise<string | null>;
  /** The `why` tool's handler (decision records behind a file); the tool is left out without it. */
  why?: (input: { path: string; line?: number }) => Promise<unknown>;
  /** show_surface and update_surface (A2UI, experimental); left out without it. */
  surfaces?: Pick<SurfaceController, "show" | "update">;
};

const SHOW_SURFACE_DESCRIPTION = [
  "Experimental. Show an A2UI v1.0 surface in the user's pane: native components from vc's catalog, not HTML.",
  "messages: one createSurface (catalogId \"vc.local:catalog/v1\") and the updateComponents and updateDataModel that fill it.",
  "Returns at once with {status: \"shown\"}; a Button's action reaches you later as a chat message. The same surfaceId again replaces it.",
  `The renderer's checks run first: a rejected surface comes back as an error and is not shown. ${SEE_PROMPT}, section show_surface.`,
].join(" ");

const UPDATE_SURFACE_DESCRIPTION = [
  "Experimental. Change surfaces shown with show_surface: updateComponents, updateDataModel (one path, the user's other input stays)",
  "or deleteSurface. Checked like show_surface; nothing changes when a message is rejected. Returns {status: \"updated\", surfaces}.",
].join(" ");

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
  const { contracts, files, compare, drawings, confirm, head, why, openLive, surfaces } = deps;
  const askerOf = async (extra: unknown): Promise<Asker> => (deps.askerFor ? deps.askerFor(callToolUseId(extra)).catch(() => MAIN_ASKER) : MAIN_ASKER);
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
          wait: z
            .boolean()
            .optional()
            .describe("false: return at once with {status: \"shown\"} and go on; the user's Send reaches you later as a chat message. Default true: wait for Send"),
        },
        async ({ file, html, replaces, wait }, extra) => {
          try {
            if (GENERATED_SCREEN.test(file)) throw new Error(`file names starting with contract- or compare- are vc's own; use another name than "${file}"`);
            const asker = await askerOf(extra);
            const outcome = await broker.show(file, html, replaces, { wait: wait !== false, asker });
            return { content: await screenToolContent(outcome, drawings) };
          } catch (e) {
            return { content: [{ type: "text", text: (e as Error).message }], isError: true };
          }
        },
      ),
      tool(
        "update_screen",
        UPDATE_DESCRIPTION,
        {
          file: z.string().describe("The open screen's file name"),
          html: z.string().describe("The new HTML fragment for it"),
        },
        async ({ file, html }) => {
          // As show_screen: vc owns these screens' Approve choice and field names.
          if (GENERATED_SCREEN.test(file)) return { content: [{ type: "text" as const, text: `${file} is vc's own screen; it cannot be updated` }], isError: true };
          const r = broker.update(file, html);
          if (!r.ok) return { content: [{ type: "text" as const, text: r.error }], isError: true };
          return { content: [{ type: "text" as const, text: JSON.stringify({ status: "updated", file, rev: r.card.rev }) }] };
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
                topic: z.string().optional().describe('Record topic, e.g. "settings-page"; default: the mockup name without -vN'),
                supersedes: z.string().optional().describe('Number of the decision record this build replaces, e.g. "0003"; default: the active record with the same topic'),
              },
              async (input, extra) => {
                try {
                  const result = await submitContract(broker, contracts, files, input, { head, asker: await askerOf(extra) });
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
              async (input, extra) => {
                try {
                  return { content: [{ type: "text" as const, text: JSON.stringify(await compare(input, await askerOf(extra))) }] };
                } catch (e) {
                  return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
                }
              },
            ),
          ]
        : []),
      ...(openLive
        ? [
            tool(
              "open_live",
              OPEN_LIVE_DESCRIPTION,
              { url: z.string().describe("The page, e.g. http://localhost:5173/settings") },
              async ({ url }) => {
                try {
                  return { content: [{ type: "text" as const, text: JSON.stringify(await openLive(url)) }] };
                } catch (e) {
                  return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
                }
              },
            ),
          ]
        : []),
      ...(surfaces
        ? [
            tool(
              "show_surface",
              SHOW_SURFACE_DESCRIPTION,
              {
                title: z.string().describe("What the pane's tab shows for this surface"),
                messages: z.array(z.record(z.string(), z.unknown())).describe("A2UI v1.0 messages, createSurface first"),
              },
              async (input) => {
                try {
                  return { content: [{ type: "text" as const, text: JSON.stringify(surfaces.show(input)) }] };
                } catch (e) {
                  return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
                }
              },
            ),
            tool(
              "update_surface",
              UPDATE_SURFACE_DESCRIPTION,
              { messages: z.array(z.record(z.string(), z.unknown())).describe("A2UI v1.0 messages for open surfaces") },
              async (input) => {
                try {
                  return { content: [{ type: "text" as const, text: JSON.stringify(surfaces.update(input)) }] };
                } catch (e) {
                  return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
                }
              },
            ),
          ]
        : []),
      ...(why
        ? [
            tool(
              "why",
              WHY_DESCRIPTION,
              {
                path: z.string().describe("The file, relative to the session folder or absolute"),
                line: z.number().int().min(1).optional().describe("A line of it: only records whose build wrote that line (git blame)"),
              },
              async (input) => {
                try {
                  return { content: [{ type: "text" as const, text: JSON.stringify(await why(input)) }] };
                } catch (e) {
                  return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
                }
              },
              { annotations: { readOnlyHint: true } },
            ),
          ]
        : []),
      ...(files
        ? [
            tool(
              "save_skill_record",
              SAVE_SKILL_RECORD_DESCRIPTION,
              {
                skill: z.string().describe('The skill\'s name, e.g. "triage"'),
                slug: z.string().describe('What this run is about, e.g. "42" or "server"'),
                markdown: z.string().describe("The whole record"),
              },
              async (input) => {
                try {
                  const at = head ? await head().catch(() => null) : null;
                  const { status, file } = saveSkillRecord(files, input, at);
                  return { content: [{ type: "text" as const, text: JSON.stringify({ status, file }) }] };
                } catch (e) {
                  return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
                }
              },
            ),
            tool(
              "read_skill_record",
              READ_SKILL_RECORD_DESCRIPTION,
              { skill: z.string().describe('The skill\'s name, e.g. "triage"'), slug: z.string().describe("The slug it was saved under") },
              async (input) => {
                try {
                  return { content: [{ type: "text" as const, text: JSON.stringify(readSkillRecord(files, input)) }] };
                } catch (e) {
                  return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
                }
              },
              { annotations: { readOnlyHint: true } },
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
