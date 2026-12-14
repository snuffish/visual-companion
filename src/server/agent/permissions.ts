import { randomUUID } from "node:crypto";
import type { CanUseTool, PermissionResult, PermissionUpdate } from "@anthropic-ai/claude-agent-sdk";
import { CAPS, type ApprovalCard, type Card, type Question, type QuestionCard, type TrustCard } from "../../shared/protocol.js";

export const SHOW_SCREEN_TOOL = "mcp__vc__show_screen";
export const SUBMIT_CONTRACT_TOOL = "mcp__vc__submit_contract";
export const COMPARE_SCREEN_TOOL = "mcp__vc__compare_screen";
/** The mixed-pick gate's waiver: its handler asks the user on its own card, so the call itself needs none. */
export const SKIP_COMBINED_MOCKUP_TOOL = "mcp__vc__skip_combined_mockup";
export const UPDATE_SCREEN_TOOL = "mcp__vc__update_screen";
/** Opens a local app in the Live pane: its handler asks for each new origin on the app's own card. */
export const OPEN_LIVE_TOOL = "mcp__vc__open_live";
export const WHY_TOOL = "mcp__vc__why";
/** A skill's note in the session folder: a skill and slug, never a path. */
export const SAVE_SKILL_RECORD_TOOL = "mcp__vc__save_skill_record";
export const READ_SKILL_RECORD_TOOL = "mcp__vc__read_skill_record";
/** A2UI surfaces (experimental): checked A2UI data in vc's own pane, never code. */
export const SHOW_SURFACE_TOOL = "mcp__vc__show_surface";
export const UPDATE_SURFACE_TOOL = "mcp__vc__update_surface";
/** The app's own tools: allowed without a card, but only from the in-process server (source "sdk"). */
export const AUTO_ALLOWED_TOOLS: ReadonlySet<string> = new Set([SHOW_SCREEN_TOOL, UPDATE_SCREEN_TOOL, SUBMIT_CONTRACT_TOOL, COMPARE_SCREEN_TOOL, SKIP_COMBINED_MOCKUP_TOOL, WHY_TOOL, OPEN_LIVE_TOOL, SAVE_SKILL_RECORD_TOOL, READ_SKILL_RECORD_TOOL, SHOW_SURFACE_TOOL, UPDATE_SURFACE_TOOL]);

type Pending = {
  card: Card;
  /** Returns false when the answer is malformed; the card then stays open. */
  settle: (answer: unknown) => boolean;
  cancel: (reason: string) => void;
};

export type CardEvents = { onCard: (card: Card) => void; onClosed: (id: string) => void };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Black-box text for an approval card, never cut: Allow approves the whole input, so the card shows all
 * of it (its `.card-code` block scrolls). A cut would let a long command hide its end from the user.
 */
export function approvalDetail(tool: string, input: Record<string, unknown>): string {
  const pick = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : undefined);
  return pick("command") ?? pick("file_path") ?? pick("notebook_path") ?? pick("url") ?? pick("pattern") ?? JSON.stringify(input);
}

/**
 * The single rule "Always" may add: the CLI's first allow-rule suggestion, moved to this
 * app session. Other suggestions (setMode, addDirectories, saved destinations) are dropped,
 * so "Always" can never switch the session to accept-edits or write a settings file (spike P6).
 */
export function sessionRule(suggestions: PermissionUpdate[] | undefined): { update: PermissionUpdate; text: string } | null {
  for (const s of suggestions ?? []) {
    if (s.type === "addRules" && s.behavior === "allow" && s.rules.length > 0) {
      const update: PermissionUpdate = { type: "addRules", rules: s.rules, behavior: "allow", destination: "session" };
      const text = s.rules.map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName)).join(", ");
      return { update, text };
    }
  }
  return null;
}

/**
 * Approval, question and trust cards. Each card has a random id; only an answer for a
 * pending id counts, and the first answer wins.
 */
export class CardBroker {
  private pending = new Map<string, Pending>();

  constructor(
    private events: CardEvents,
    private newId: () => string = randomUUID,
  ) {}

  cards(): Card[] {
    return [...this.pending.values()].map((p) => p.card);
  }

  has(id: string): boolean {
    return this.pending.has(id);
  }

  private open(card: Card, settle: Pending["settle"], cancel: Pending["cancel"], signal?: AbortSignal): void {
    // Aborted before the card opened: the abort event will not fire again, so answer now and show nothing.
    if (signal?.aborted) return cancel("The request was interrupted.");
    this.pending.set(card.id, { card, settle, cancel });
    signal?.addEventListener("abort", () => this.close(card.id, (p) => p.cancel("The request was interrupted.")), { once: true });
    this.events.onCard(card);
  }

  private close(id: string, run: (p: Pending) => boolean | void): boolean {
    const p = this.pending.get(id);
    if (!p) return false;
    if (run(p) === false) return false;
    this.pending.delete(id);
    this.events.onClosed(id);
    return true;
  }

  /** Answer from a browser tab. Unknown or already-answered ids return false and change nothing. */
  answer(id: string, answer: unknown): boolean {
    return this.close(id, (p) => p.settle(answer));
  }

  /**
   * A tab's answer: the error to send back when the card is still open because the answer did not
   * settle it (incomplete), or null. An id that is not a string, unknown or already closed is ignored.
   */
  answerFromTab(id: unknown, answer: unknown): string | null {
    if (typeof id !== "string") return null;
    const known = this.has(id);
    return !this.answer(id, answer) && known && this.has(id) ? "That answer is incomplete." : null;
  }

  /** Denies every approval and question, declines trust. Returns how many cards were open. */
  cancelAll(reason: string): number {
    const ids = [...this.pending.keys()];
    for (const id of ids) this.close(id, (p) => p.cancel(reason));
    return ids.length;
  }

  canUseTool: CanUseTool = (toolName, input, opts) => {
    if (AUTO_ALLOWED_TOOLS.has(toolName) && opts.mcpServer?.source === "sdk") {
      return Promise.resolve({ behavior: "allow", updatedInput: input });
    }
    if (toolName === "AskUserQuestion") return this.askQuestion(input, opts.signal);
    return this.askApproval(toolName, input, opts.suggestions, opts.signal);
  };

  /** An approval card the app asks itself (no rule to remember): true when the user allows it. */
  async confirm(tool: string, detail: string): Promise<boolean> {
    const r = await this.askApproval(tool, { url: detail }, undefined, new AbortController().signal);
    return r.behavior === "allow";
  }

  private askApproval(tool: string, input: Record<string, unknown>, suggestions: PermissionUpdate[] | undefined, signal: AbortSignal): Promise<PermissionResult> {
    const rule = sessionRule(suggestions);
    const card: ApprovalCard = { id: this.newId(), kind: "approval", tool, detail: approvalDetail(tool, input), rule: rule?.text ?? null };
    return new Promise((resolve) => {
      const settle = (answer: unknown): boolean => {
        if (!isObj(answer)) return false;
        const note = typeof answer.note === "string" ? answer.note.slice(0, CAPS.value).trim() : "";
        if (answer.decision === "allow") resolve({ behavior: "allow", updatedInput: input });
        else if (answer.decision === "always" && rule) resolve({ behavior: "allow", updatedInput: input, updatedPermissions: [rule.update] });
        else if (answer.decision === "deny") resolve({ behavior: "deny", message: note ? `The user denied this: ${note}` : "The user denied this." });
        else return false;
        return true;
      };
      const cancel = (reason: string) => resolve({ behavior: "deny", message: reason });
      this.open(card, settle, cancel, signal);
    });
  }

  private askQuestion(input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> {
    const questions = (Array.isArray(input.questions) ? input.questions : []) as Question[];
    const card: QuestionCard = { id: this.newId(), kind: "question", questions };
    return new Promise((resolve) => {
      const settle = (answer: unknown): boolean => {
        if (!isObj(answer) || !isObj(answer.answers)) return false;
        const answers: Record<string, string> = {};
        for (const q of questions) {
          const a = answer.answers[q.question];
          if (typeof a !== "string" || !a.trim() || a.length > CAPS.value) return false;
          answers[q.question] = a;
        }
        const updatedInput: Record<string, unknown> = { ...input, answers };
        if (isObj(answer.annotations)) {
          const annotations: Record<string, { notes: string }> = {};
          for (const [q, v] of Object.entries(answer.annotations)) {
            if (q in answers && isObj(v) && typeof v.notes === "string" && v.notes.trim()) annotations[q] = { notes: v.notes.slice(0, CAPS.value) };
          }
          if (Object.keys(annotations).length) updatedInput.annotations = annotations;
        }
        resolve({ behavior: "allow", updatedInput });
        return true;
      };
      const cancel = (reason: string) => resolve({ behavior: "deny", message: reason });
      this.open(card, settle, cancel, signal);
    });
  }

  /** Bare start: ask once before project hooks and settings load. Cancel counts as "no". */
  askTrust(cwd: string): Promise<boolean> {
    const card: TrustCard = { id: this.newId(), kind: "trust", cwd };
    return new Promise((resolve) => {
      const settle = (answer: unknown): boolean => {
        if (!isObj(answer) || typeof answer.trusted !== "boolean") return false;
        resolve(answer.trusted);
        return true;
      };
      this.open(card, settle, () => resolve(false));
    });
  }
}
