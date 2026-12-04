import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { SyncHookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import type { ClientMsg, ScreenDiffResult, ServerMsg } from "../../shared/protocol.js";
import { editTarget, insideProject, type EditInput } from "../agent/agent.js";
import type { CardBroker } from "../agent/permissions.js";
import { GENERATED_SCREEN, type ContractStore } from "../decisions/contract.js";
import { saveDecision } from "../decisions/decision-record.js";
import { readResultsLog } from "../decisions/decisions.js";
import { renderExport, type ExportInput } from "../decisions/export.js";
import { mixGateReason, pendingMix } from "../decisions/mix-gate.js";
import { detachedAnswerText, restoredAnswerText, type FoundScreens } from "../screens/screen-log.js";
import { combinedName, type BlockingOutcome, type ScreenBroker } from "../screens/show-screen.js";
import { checkImages } from "./caps.js";
import { AGENT_STOPPED, replyError, type HubCore } from "./hub-core.js";
import type { Client } from "./hub-types.js";

/**
 * The screen side of the Hub: answers from the pane, restored screens, the pixel diff, decision
 * records, the session export, and the mixed-pick gate on edits.
 */
export class ScreenController {
  /** The sessions this run continues (restoreSession's lineage); their lines count for the mixed-pick gate. */
  private lineageIds = new Set<string>();
  /** One screen diff at a time: each takes two headless screenshots. */
  private diffing = false;
  /** Screens whose decision record is being written: a second click waits for the first. */
  private recording = new Set<string>();

  constructor(
    private hub: HubCore,
    private screens: ScreenBroker,
    private contracts: ContractStore,
    private cards: CardBroker,
  ) {
    screens.onDetachedAnswer = (o) => {
      if (o.status === "sent") this.hub.submit(detachedAnswerText(o.file, o.result, o.combined), undefined, o.images);
    };
  }

  setLineage(ids: Iterable<string>): void {
    this.lineageIds = new Set(ids);
  }

  /**
   * The agent's PreToolUse hook on edits: a project file edit waits until the user has seen their last
   * mixed pick combined (decisions/mix-gate.ts). Artifact files stay writable. A vc error lets the edit through.
   */
  onBeforeEdit(input: EditInput): SyncHookJSONOutput {
    try {
      const { files, context } = this.hub.opts;
      const target = editTarget(input.toolName, input.toolInput);
      if (target === null) return {};
      const sessions = new Set(this.lineageIds);
      if (files.session) sessions.add(files.session);
      const own = readResultsLog(files.dir).filter((l) => typeof l.session === "string" && sessions.has(l.session));
      const mix = pendingMix([...files.inherited, ...own]);
      if (!mix || !insideProject(target, context.cwd, [files.root])) return {};
      return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: mixGateReason(mix) } };
    } catch (e) {
      process.stderr.write(`vc: the mixed-pick check failed, so the edit goes through: ${(e as Error).message}\n`);
      return {};
    }
  }

  /** The pane's messages: an answer, a click path, a pixel diff, a decision record, the export. */
  handle(client: Client, msg: Extract<ClientMsg, { type: "screen-submit" | "screen-event" | "diff-screens" | "save-decision" | "export-session" }>): void {
    if (msg.type === "screen-submit") this.submit(client, msg);
    else if (msg.type === "screen-event") this.event(msg);
    else if (msg.type === "diff-screens") void this.diff(client, msg);
    else if (msg.type === "save-decision") void this.saveDecision(client, msg.screen);
    else client.send(this.exportSession());
  }

  private submit(client: Client, msg: Extract<ClientMsg, { type: "screen-submit" }>): void {
    if (typeof msg.id !== "string") return;
    if (this.screens.isRestored(msg.id)) {
      const agent = this.hub.agent();
      if (!agent) return client.send({ type: "error", message: "Wait for Claude Code to start, then send the screen." });
      if (agent.isClosed) return client.send({ type: "error", message: AGENT_STOPPED });
    }
    const images = checkImages(msg.images);
    if (!images.ok) return client.send({ type: "error", message: images.error });
    const r = this.screens.submit(msg.id, msg.result, images.value, msg.combined);
    if (!r.ok && this.screens.current()?.id === msg.id) client.send({ type: "error", message: r.error });
  }

  private event(msg: Extract<ClientMsg, { type: "screen-event" }>): void {
    if (typeof msg.id === "string") this.screens.event(msg.id, msg.event);
  }

  private async diff(client: Client, msg: Extract<ClientMsg, { type: "diff-screens" }>): Promise<void> {
    const { before, after } = msg;
    if (typeof before !== "string" || typeof after !== "string") return;
    const reply = (r: { diff?: ScreenDiffResult; error?: string }) => client.send({ type: "screen-diff", before, after, ...r });
    const { diffScreens } = this.hub.opts;
    if (!diffScreens) return reply({ error: "Pixel diff is not available here." });
    if (this.screens.html(before) === null || this.screens.html(after) === null) return reply({ error: "Both screens must be ones shown in this session." });
    if (this.diffing) return reply({ error: "A diff is already running; try again in a moment." });
    this.diffing = true;
    try {
      reply({ diff: await diffScreens(before, after, typeof msg.width === "number" ? msg.width : undefined) });
    } catch (e) {
      reply({ error: (e as Error).message });
    } finally {
      this.diffing = false;
    }
  }

  /**
   * The whole session as one HTML file: every screen shown (static, picks marked), what the user sent,
   * the contracts. Written to `export.html` in the session folder and sent to the tab to download.
   */
  exportSession(): Extract<ServerMsg, { type: "session-export" }> {
    try {
      const { files, context, frameCss } = this.hub.opts;
      const screens: ExportInput["screens"] = [];
      for (const card of this.screens.history()) {
        const html = this.screens.html(card.id);
        if (html === null || GENERATED_SCREEN.test(card.file)) continue;
        const dir = this.screens.filesDir(card.id) ?? undefined;
        screens.push({ file: card.file, html, dir });
        // A mixed pick the user looked at combined in the screen: that view follows the screen.
        const combined = dir ? join(dir, combinedName(card.file)) : null;
        if (combined && existsSync(combined)) screens.push({ file: combinedName(card.file), html: readFileSync(combined, "utf8"), dir, combinedOf: card.file });
      }
      const date = new Date(this.hub.clock.now());
      const html = renderExport({
        cwd: context.cwd,
        session: this.hub.agent()?.sessionId ?? context.sessionId,
        date,
        screens,
        lines: [...files.inherited, ...readResultsLog(files.dir)],
        contracts: this.contracts.all(),
        frameCss: frameCss?.() ?? "",
        contentDir: files.content,
        sessionDir: files.dir,
      });
      const path = join(files.dir, "export.html");
      writeFileSync(path, html, { mode: 0o600 });
      chmodSync(path, 0o600);
      const project = basename(context.cwd).replace(/[^\w.-]+/g, "-") || "session";
      return { type: "session-export", name: `${project}-vc-${date.toISOString().slice(0, 10)}.html`, html, path };
    } catch (e) {
      return { type: "session-export", error: (e as Error).message };
    }
  }

  private async saveDecision(client: Client, screen: unknown): Promise<void> {
    if (typeof screen !== "string" || this.recording.has(screen)) return;
    this.recording.add(screen);
    try {
      const { files, context, repoRoot } = this.hub.opts;
      const mockup = (file: string) => {
        const id = this.screens.idOf(file);
        const html = id ? this.screens.html(id) : null;
        const dir = id ? this.screens.filesDir(id) : null;
        return html !== null && dir ? { html, dir } : null;
      };
      const path = await saveDecision({ contracts: this.contracts, files, cwd: context.cwd, confirm: (t, d) => this.cards.confirm(t, d), mockup, repoRoot }, screen);
      this.hub.notice(`Saved the decision for ${screen} to ${path}. vc does not commit it: commit it with the build.`);
    } catch (e) {
      replyError(client, e);
    } finally {
      this.recording.delete(screen);
    }
  }

  /**
   * Brings back the screens an earlier vc run showed in the session this one continues.
   * A screen that was still waiting waits again; its answer goes to Claude as a message.
   */
  restore(found: FoundScreens): void {
    if (!found.screens.length) return;
    this.screens.restore(found, (o) => this.answerRestored(o));
    const n = found.screens.length;
    const last = found.screens[n - 1]!.file;
    this.hub.transcript().addNotice(
      found.pending
        ? `Brought back ${n === 1 ? "the screen" : `${n} screens`} from before vc stopped. ${last} is waiting again: Send gives your answer to Claude as a message.`
        : `Brought back ${n === 1 ? "the screen" : `${n} screens`} from before vc stopped.`,
    );
    this.hub.rehello();
  }

  private answerRestored(o: BlockingOutcome): void {
    if (o.status !== "sent") return;
    this.hub.submit(restoredAnswerText(o.file, o.result), undefined, o.images);
  }
}
