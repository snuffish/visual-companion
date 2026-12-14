// Wire types shared by the server and the web client. Type-only imports: the web build reads this file too.

import { MAX_ENTRIES, MAX_LABEL, MAX_VALUE } from "./limits.js";
import type { CarriedFieldName, Confidence, ResultFieldValues } from "./result-fields.js";

export type ScreenResult = {
  choices: string[];
  fields: Record<string, string>;
  ranks: Record<string, string[]>;
  sliders: Record<string, number>;
  /** `carried`: the comment came over from the earlier version and the user kept it. */
  comments: { selector: string; note: string; carried?: boolean; choice?: string; part?: string }[];
  message: string;
  /** Picked and recommended choice values → the option's title, as the screen showed it. */
  labels?: Record<string, string>;
  /** Choice values the screen marked `.recommended`. */
  recommended?: string[];
} & ResultFieldValues;

export type Verdict = "decide" | "defer" | "delegate";

export type QuestionOption = { label: string; description: string; preview?: string };
export type Question = { question: string; header: string; multiSelect: boolean; options: QuestionOption[] };

export type ApprovalCard = {
  id: string;
  kind: "approval";
  tool: string;
  /** Command, path or short input summary shown in the black box. */
  detail: string;
  /** Rule "Always" would add for this session, e.g. `Bash(npm test)`; null when the CLI offered none. */
  rule: string | null;
};
export type QuestionCard = { id: string; kind: "question"; questions: Question[] };
export type TrustCard = { id: string; kind: "trust"; cwd: string };
export type Card = ApprovalCard | QuestionCard | TrustCard;

/**
 * Who showed a screen: the main thread, one subagent (`id` is its task id, `label` its description,
 * both from the SDK stream, never from the screen), or `vc show` from a terminal.
 */
export type Asker = { kind: "main" | "subagent" | "cli"; id?: string; label?: string };

export type ScreenCard = {
  id: string;
  file: string;
  index: number;
  total: number;
  url: string;
  /** The earlier screen this one is a new version of: named by Claude, or by the `-vN` file name. */
  replaces?: string;
  /** What the user sent on that earlier version, put back on this one as a starting point. */
  carry?: { from: string; state: CarriedState };
  /** Bumped each time Claude updates the open screen in place (update_screen); the pane reloads it, picks kept. */
  rev?: number;
  /** Set while the screen waits for the user: who asked, and when (ms). */
  asker?: Asker;
  openedAt?: number;
  /** The lowest `data-confidence` on the screen's recommendation, read from its HTML: the inbox puts unsure ones first. */
  confidence?: Confidence;
  /** How the screen closed, once it has: the strip and finder show it. Absent while it waits, and on restored screens. */
  outcome?: ScreenCardOutcome;
};

/**
 * A closed screen's outcome for the pane's navigation: the status, the picked choice values (at most
 * `OUTCOME_CHOICES`, each cut to `OUTCOME_CHOICE_LEN` characters, since screens choose them) and how
 * many comments were sent. No comment text travels.
 */
export type ScreenCardOutcome = { status: ScreenStatus; choices: string[]; commentCount: number };
export const OUTCOME_CHOICES = 3;
export const OUTCOME_CHOICE_LEN = 12;

/**
 * The app open in the Live pane. `url` is where the pane frames it (the live port, which forwards to
 * the approved origin); `target` is the app's own URL as the user or Claude gave it. `rev` changes
 * each time it is opened, so the pane reloads it.
 */
export type LiveCard = { url: string; target: string; origin: string; rev: number; by: "claude" | "user" };

/**
 * An A2UI surface Claude showed (show_surface, experimental): its id, the title the pane shows, and
 * `rev`, bumped on each update. Its A2UI messages travel beside it, not in the card.
 */
export type SurfaceCard = { id: string; title: string; rev: number };
/** A surface with every A2UI message it got so far, oldest first: replaying them rebuilds it. */
export type SurfaceLog = { surface: SurfaceCard; messages: unknown[] };

/** The parts of a sent result that carry over to a new version of the screen. */
export type CarriedState = Pick<ScreenResult, "choices" | "fields" | "ranks" | "sliders" | "comments" | CarriedFieldName>;

export type AuthState = "starting" | "subscription" | "failed";

/** Permission modes vc offers (flag and switcher); bypassPermissions and dontAsk are left out on purpose. */
export const PERMISSION_MODES = ["default", "acceptEdits", "plan", "auto"] as const;
export type VcPermissionMode = (typeof PERMISSION_MODES)[number];

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

/** A model the session can switch to, from the SDK's supportedModels(). */
export type ModelOption = { value: string; displayName: string; description: string; resolvedModel: string | null; efforts: EffortLevel[] };

/**
 * The switcher's values in effect. null means "Default": the model, effort or mode from the user's
 * settings. Always what the SDK reported in effect, never only what was asked for.
 */
export type SessionSettings = { model: string | null; effort: EffortLevel | null; mode: string | null; models: ModelOption[] };

/** A build contract's progress: rows proposed, all agreed, code written, compared, approved by the user. */
export type ContractState = "proposed" | "agreed" | "built" | "compared" | "approved";
/** What the header chip shows of the current contract. */
/** `recorded`: the decision record "Save to repo" wrote, relative to the repository root. */
/** `supersedes`: the decision record Save to repo would mark superseded (approved and not saved yet). */
export type ContractStatus = { screen: string; state: ContractState; rows: number; open: number; recorded?: string; supersedes?: string };

/**
 * A note a vc skill saved in this session or one it continues (`save_skill_record`), for the Decisions tab.
 * `id` is `skill:<skill>/<slug>`: open-record takes it like a record's number.
 */
export type SkillRecordSummary = { id: string; skill: string; slug: string; file: string; saved: string };

/** One decision record in `docs/decisions`, for the History panel's Decisions tab. */
export type RecordSummary = {
  id: string;
  /** "legacy": a `.md` with no JSON (not checked); "invalid": the JSON does not read. */
  status: "active" | "superseded" | "revoked" | "legacy" | "invalid";
  title: string;
  topic: string | null;
  date: string | null;
  /** The mockup's file name. */
  screen: string | null;
  files: string[];
  /** One line: what was picked. */
  pick: string | null;
  supersedes: string | null;
  supersededBy: string | null;
  revoked: string | null;
  hasMockup: boolean;
  error?: string;
};

/**
 * Where Back hands the session over: a terminal (`claude --resume`) or the Claude desktop app, which
 * imports a session's transcript from a `claude://resume?session=<id>` link.
 */
export type ReturnTarget = "cli" | "desktop";

/**
 * Which session Back hands over when vc runs a copy of one (`vc --fork`): the original, which vc's
 * copy never wrote to, with a hand-back note of what was decided (the default); or the copy itself.
 */
export type BackTo = "original" | "copy";

export type SessionContext = {
  cwd: string;
  forkOf: string | null;
  sessionId: string | null;
  /** The session goes on in place (vc --continue or Resume), not as a fork. */
  resumed?: boolean;
  /** Where vc was started from, so Back returns there. Absent: the terminal. */
  returnTo?: ReturnTarget;
  /**
   * The session vc was started to continue as a copy (`vc --fork <id>`, or a session forked from History):
   * with BackTo "original", Back returns there. Null or absent: Back hands over the session vc runs.
   */
  origin?: string | null;
};

/** What Back leaves for the original session: a note file and the one-line message that points to it. */
export type Handback = { path: string; message: string };

export type Handover = {
  /** The terminal command; also the fallback when the app does not open. */
  command: string;
  cwd: string;
  /** The session Back returns to. */
  sessionId: string;
  resultPath: string;
  /** Back returns to the session vc was started to continue as a copy (BackTo "original"). */
  toOriginal: boolean;
  /** BackTo "copy": the original session, older than the copy, which the user should leave alone. */
  originalId: string | null;
  /** BackTo "original": vc's own copy, kept with the app's conversation, which nobody continues by default. */
  copyId: string | null;
  /** BackTo "original" after vc's copy ran a turn: the note for the original session. */
  handback: Handback | null;
  returnTo: ReturnTarget;
  /** Opens the session in the Claude desktop app (appResumeUrl or appContinueUrl); null with no session yet. */
  appUrl: string | null;
  /** vc asked the OS to open appUrl (returnTo desktop); false when it could not. */
  openedApp: boolean;
};

/** The desktop app's deep link that imports a Claude Code session by id and opens it. */
export function appResumeUrl(sessionId: string): string {
  return `claude://resume?session=${encodeURIComponent(sessionId)}`;
}

/** A desktop app session id (`CLAUDE_CODE_HOST_SESSION_ID`), the only kind `claude://code/continue` takes. */
export const HOST_SESSION_ID = /^local_[A-Za-z0-9-]{1,64}$/;

/**
 * The desktop app's deep link that opens one of its own sessions by its host id (`local_<id>`), without the
 * transcript import the resume link runs (app.asar `claudeURLHandler`, `/continue` with `^local_[A-Za-z0-9-]{1,64}$`).
 */
export function appContinueUrl(hostSessionId: string): string {
  return `claude://code/continue?session=${encodeURIComponent(hostSessionId)}`;
}

/** The button and dialog wording for a return target. */
export function returnLabel(to: ReturnTarget | undefined): string {
  return to === "desktop" ? "Claude app" : "CLI";
}

/**
 * A decision record behind an element picked in the Live pane (D7): what was picked and recommended,
 * whether it has a mockup copy, and the contract rows that hit the element.
 */
export type LiveWhyRecord = {
  id: string;
  topic: string;
  picked: string[];
  recommended: string[];
  followed: boolean | null;
  confidence?: Confidence;
  mockup: boolean;
  rows: { id: string; label: string; selector?: string }[];
};

/** A plan rate-limit window (claude.ai subscription), from the SDK's rate_limit_event. */
export type RateLimit = { window: string; utilization: number | null; resetsAt: number | null; status: "allowed" | "allowed_warning" | "rejected" };

/** Session usage for the top-bar meter. Costs are the SDK's API-price estimates, not a bill. */
export type UsageInfo = {
  model: string | null;
  /** How full the context window is, from getContextUsage. */
  context: { tokens: number; max: number; percent: number } | null;
  costUsd: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  turns: number;
  lastTurnMs: number | null;
  /** Latest reading per window (five_hour, seven_day, ...). */
  rateLimits: RateLimit[];
};

export const EMPTY_USAGE: UsageInfo = {
  model: null,
  context: null,
  costUsd: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  turns: 0,
  lastTurnMs: null,
  rateLimits: [],
};

/** One step of a subagent's work: a tool call with its status, or text it wrote. */
export type SubagentStep =
  | { kind: "tool"; id: string; name: string; detail: string; status: "running" | "done" | "error" }
  | { kind: "text"; text: string };

export type SubagentStatus = "running" | "completed" | "failed" | "stopped";

/** A subagent (Agent tool) of this session, from the SDK's task events and its forwarded messages. */
export type SubagentInfo = {
  /** The SDK's task_id. */
  id: string;
  /** The main thread's Agent tool call that started it; null when the SDK did not say. */
  toolUseId: string | null;
  /** task_id of the subagent that started this one; null when the main thread did. */
  parentId: string | null;
  description: string;
  /** subagent_type, e.g. Explore or general-purpose. */
  agentType: string | null;
  /** The `name` the main thread gave it in the Agent call, if any: SendMessage reaches it by that name. */
  name?: string;
  prompt: string | null;
  status: SubagentStatus;
  background: boolean;
  startedAt: number;
  endedAt: number | null;
  tokens: number | null;
  toolUses: number;
  /** The SDK's summary when it ended, or the reason it failed. */
  summary: string | null;
  /** The Agent tool's result as the main thread got it (foreground subagents). */
  result: string | null;
  /** Newest last; the oldest drop off past SUBAGENT_STEPS. */
  steps: SubagentStep[];
  /** Steps dropped off the front. */
  droppedSteps: number;
};

/** Steps kept per subagent; the viewer says how many older ones it no longer has. */
export const SUBAGENT_STEPS = 300;

/** A slash command or skill the session offers, for the composer's `/` menu. */
export type SlashCommandInfo = { name: string; description: string; argumentHint: string };

/** A past Claude Code session, as the History panel lists it. */
export type SessionSummary = {
  sessionId: string;
  title: string;
  cwd: string;
  lastModified: number;
  gitBranch: string | null;
  /** Screens vc showed in the session whose files still exist: what a Continue here brings back. */
  screens: number;
};

/** A past session whose conversation mentions the searched words, with the words in context. */
export type SessionMatch = { sessionId: string; snippet: string };

/** Shortest query the content search runs for; shorter ones match almost every session. */
export const SEARCH_MIN = 2;

export type ServerMsg =
  /** Answer to list-sessions, newest first. `current` is the session this app is in, if it has one yet. */
  | { type: "sessions"; sessions: SessionSummary[]; current: string | null }
  /** Answer to preview-session: the past conversation as UIMessage[], read-only. */
  | { type: "session-preview"; sessionId: string; cwd: string; messages: unknown[] }
  /** Answer to search-sessions: listed sessions whose conversation mentions `query`, newest first. */
  | { type: "session-matches"; query: string; matches: SessionMatch[] }
  /** Answer to list-records: the repository's decision records, newest first. */
  | { type: "records"; root: string; records: RecordSummary[]; skillRecords?: SkillRecordSummary[] }
  /** Answer to open-record: its Markdown, and where the frame shows its mockup copy (null when there is none). */
  | { type: "record"; id: string; md: string; mockupUrl: string | null }
  | {
      type: "hello";
      context: SessionContext;
      auth: AuthState;
      /** Why Claude Code did not start, when auth is "failed". */
      authError?: string;
      /** AG-UI thread id of this app session; useChat's threadId. */
      threadId: string;
      /** Transcript as TanStack UIMessage[] (typed in the web client; this file has no imports). */
      messages: unknown[];
      cards: Card[];
      /** Every screen waiting for the user (the inbox), oldest first. */
      openScreens: ScreenCard[];
      busy: boolean;
      handover: Handover | null;
      stopped: boolean;
      usage: UsageInfo;
      /** Commands known so far; later changes arrive as "commands". */
      commands?: SlashCommandInfo[];
      /** Every screen shown in this app so far, oldest first, for stepping back through them. */
      screens?: ScreenCard[];
      /** The current build contract, if any. */
      contract?: ContractStatus | null;
      /** Stopped, but the session can be resumed in place (Claude Code stopped; vc still runs). */
      resumable?: boolean;
      /** Model, effort and permission mode in effect, and the models to pick from. */
      settings?: SessionSettings;
      /** Subagents of this session so far, oldest first; changes arrive as "subagent". */
      subagents?: SubagentInfo[];
      /** The app open in the Live pane, if any; changes arrive as "live". */
      live?: LiveCard | null;
      /** A2UI surfaces open in this session, oldest first, with their messages; changes arrive as "surface". */
      surfaces?: SurfaceLog[];
    }
  /**
   * A2UI messages for one surface. `reset`: `messages` is the whole log (a new surface, or one shown
   * again under its id), so the tab drops what it had for that id first; otherwise they follow on.
   */
  | { type: "surface"; surface: SurfaceCard; messages: unknown[]; reset: boolean }
  | { type: "surface-closed"; id: string }
  /** The user's action on a surface reached Claude (as a chat message). */
  | { type: "surface-sent"; id: string }
  /** The Live pane opened an app (open_live or the user), or closed it. */
  | { type: "live"; live: LiveCard | null }
  /** The Live pane's notes reached Claude: the tab that sent them clears its queue. */
  | { type: "live-sent"; count: number }
  /** The compare view's notes reached Claude: the tab that sent them reloads the newer screen clean. */
  | { type: "compare-sent"; after: string }
  /**
   * Answer to live-why for the pick `pick`. `via: "source"`: records from the source hint's file and line.
   * `via: "selector"`: candidates whose rows carry a selector; the pane keeps those the live frame matches.
   */
  | { type: "live-why-result"; pick: string; via: "source" | "selector"; records: LiveWhyRecord[]; note: string | null }
  /** The viewer's note about subagent `id` reached Claude: the tab that sent it clears the box and pins. */
  | { type: "subagent-note-sent"; id: string }
  /** One subagent started or changed: replaces the entry with its id, or adds it. */
  | { type: "subagent"; subagent: SubagentInfo }
  | { type: "usage"; usage: UsageInfo }
  | { type: "commands"; commands: SlashCommandInfo[] }
  /** One AG-UI StreamChunk (typed in the web client). */
  | { type: "agui"; chunk: unknown }
  | { type: "card"; card: Card }
  | { type: "card-closed"; id: string }
  | { type: "screen"; screen: ScreenCard }
  | { type: "screen-closed"; id: string; status: ScreenStatus; outcome?: ScreenCardOutcome }
  /** `error`: why Claude Code did not start, with auth "failed" (the same text as the chat notice). */
  | { type: "auth"; auth: AuthState; error?: string }
  | { type: "context"; context: SessionContext }
  | { type: "busy"; busy: boolean }
  | { type: "handover"; handover: Handover }
  | { type: "error"; message: string }
  | { type: "server-stopped"; resumable?: boolean }
  | { type: "contract"; contract: ContractStatus | null }
  | { type: "session-settings"; settings: SessionSettings }
  /** Pixel diff of two screens, to the tab that asked; `error` when it could not be made. */
  | { type: "screen-diff"; before: string; after: string; diff?: ScreenDiffResult; error?: string }
  /** `vc --dev` only: dist/web or dist/runtime was rebuilt, so the page reloads itself. */
  | { type: "dev-reload" }
  | { type: "session-export"; name?: string; html?: string; path?: string; error?: string };

export type ScreenStatus = "sent" | "superseded" | "cancelled";

export type ApprovalAnswer = { decision: "allow" | "always" | "deny"; note?: string };
export type QuestionAnswer = { answers: Record<string, string>; annotations?: Record<string, { notes?: string }> };
export type TrustAnswer = { trusted: boolean };

/** A pasted image: base64 bytes, no data: prefix. */
export type ImageInput = { mimeType: string; data: string };

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

export type ClientMsg =
  /** `runId` is the id useChat made for this turn; the server puts it on the turn's chunks. */
  | { type: "send"; text: string; runId?: string; images?: ImageInput[] }
  | { type: "answer"; id: string; answer: ApprovalAnswer | QuestionAnswer | TrustAnswer }
  /** `combined`: the screen's markup with a mixed pick's parts swapped in, when the result says `mixSeen`. */
  | { type: "screen-submit"; id: string; result: unknown; images?: ImageInput[]; combined?: string }
  | { type: "screen-event"; id: string; event: unknown }
  /** Stop the current turn: deny open cards, cancel a waiting screen, interrupt Claude. */
  | { type: "interrupt" }
  | { type: "list-sessions" }
  | { type: "preview-session"; sessionId: string }
  /** Search the conversations of the sessions list-sessions returned last. */
  | { type: "search-sessions"; query: string }
  /** The decision records of the session folder's repository (read-only). */
  | { type: "list-records" }
  | { type: "open-record"; id: string }
  /** Continue a past session here, as a fork: the original transcript is left as it was. */
  | { type: "switch-session"; sessionId: string }
  /** Start a fresh session in the current folder. */
  | { type: "new-session" }
  /** After Claude Code stopped: start it again on the same session, in place. */
  | { type: "resume-session" }
  /** Switch the model for the next responses; null goes back to the default. */
  | { type: "set-model"; model: string | null }
  /** Switch the permission mode: one of PERMISSION_MODES. */
  | { type: "set-mode"; mode: string }
  /** Switch the effort level; null goes back to the default. */
  | { type: "set-effort"; effort: string | null }
  /**
   * Rewind the conversation to just before one of the user's messages: the session continues as a
   * fork cut there, and the original transcript is left as it was. `messageId` is the chat message's id.
   */
  | { type: "rewind"; messageId: string }
  /** `! <cmd>`: run a shell command in the session folder and add it and its output to the conversation. */
  | { type: "bash"; command: string }
  | { type: "back-to-cli" }
  /** Screenshot two shown screens at `width` px and diff them (compare view). */
  | { type: "diff-screens"; before: string; after: string; width?: number }
  /** Write a decision record for an approved contract into the repository (asks once per repository). */
  | { type: "save-decision"; screen: string }
  | { type: "export-session" }
  /** Open a local app in the Live pane: the same loopback rule and origin card as compare_screen. */
  | { type: "open-live"; url: string }
  | { type: "close-live" }
  /**
   * Send to Claude from the Live pane: the queued annotations (LiveAnnotation, checked on the server),
   * the note, and any pasted images. Goes to Claude as a chat message, mid-turn too.
   */
  | { type: "live-submit"; annotations: unknown[]; message: string; images?: ImageInput[] }
  /**
   * Send to Claude from the compare view: the comments and drawings on the newer screen `after`
   * (a screen state, checked like a screen result), compared with `before`. Goes as a chat message.
   */
  | { type: "compare-submit"; before: string; after: string; result: unknown; message: string; images?: ImageInput[] }
  /**
   * "Why is this here?" for an element picked in the Live pane (`pick` is its annotation id, `load` the
   * page load it was picked in): by its source hint, or the rows to test its selector against.
   */
  | { type: "live-why"; pick: string; load: string; source?: { file: string; line?: number } }
  /**
   * An A2UI action from a surface (a Button's event, with its context resolved by the renderer):
   * checked on the server and sent to Claude as a chat message, mid-turn too.
   */
  | { type: "surface-action"; action: unknown }
  /** The user closed a surface's pane tab: it is dropped, and Claude is not told. */
  | { type: "close-surface"; id: string }
  /** Stop one running subagent (its task id), not the turn. */
  | { type: "stop-subagent"; id: string }
  /**
   * A note about one subagent, to the main thread (no host message reaches a subagent). `pins`: the
   * subagent's steps to quote, by number from its first step (dropped ones count).
   */
  | { type: "subagent-note"; id: string; text: string; pins?: number[] };

/** Metadata flag on the system messages that carry a notice ("Stopped.", token rejected, ...). */
export const NOTICE_FLAG = "vcNotice";
/** Metadata flag on the system message that carries a `! <cmd>` result (a BashResult under the flag). */
export const BASH_FLAG = "vcBash";
export type BashResult = { command: string; output: string; exitCode: number | null; timedOut: boolean };

/** Caps applied to every input kind. The ones the screen runtime also enforces live in `limits.ts`. */
export const CAPS = {
  entries: MAX_ENTRIES,
  label: MAX_LABEL,
  value: MAX_VALUE,
  message: 20_000,
  wsPayload: 10 * 1024 * 1024,
  /** Pasted images per message. */
  images: 4,
  /** Base64 characters per image: about 3.75 MB of bytes, under the API's 5 MB image limit. */
  imageChars: 5_000_000,
  /** Base64 characters of all images in one message, so the frame stays under wsPayload. */
  imagesTotalChars: 9_000_000,
  /** Characters of the combined markup a screen-submit may carry (a screen's HTML with parts swapped). */
  combinedHtml: 2_000_000,
  /** Images a `vc show` screen may link to (each under imageChars, all under imagesTotalChars). */
  showImages: 16,
  /** Screens that may wait for the user at once (main, subagents and `vc show` together). */
  openScreens: 8,
} as const;

/** A pixel diff of two screens: match %, a 3×3 grid of the same, and the diff image as a data: URL. */
export type ScreenDiffResult = { percent: number; grid: number[][]; sizeMismatch: boolean; width: number; height: number; image: string };
