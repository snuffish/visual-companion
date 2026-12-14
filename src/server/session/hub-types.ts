import type { UIMessage } from "@tanstack/ai";
import type { Clock } from "../cli/lifecycle.js";
import type { ShellFn } from "../agent/bash.js";
import type { BackTo, EffortLevel, ScreenResult, Handover, ImageInput, ModelOption, RateLimit, ScreenDiffResult, ServerMsg, SessionContext, SessionMatch, SessionSummary, UsageInfo, VcPermissionMode } from "../../shared/protocol.js";
import type { SessionFiles } from "./session-files.js";

/** One reading from the agent: fields to overwrite, and/or one rate-limit window. */
export type UsageUpdate = { fields?: Partial<Omit<UsageInfo, "rateLimits">>; rateLimit?: RateLimit };

export type Client = { send: (msg: ServerMsg) => void };

/** The running query's switcher controls (Agent.control). Each rejects when the SDK refuses. */
export type SessionControl = {
  setModel: (model: string | null) => Promise<void>;
  /** Resolves with the mode now in effect. */
  setMode: (mode: VcPermissionMode) => Promise<string>;
  setEffort: (effort: EffortLevel | null) => Promise<void>;
  models: () => Promise<ModelOption[]>;
};

export type AgentLike = {
  /** Model, mode and effort switching; absent on agents that cannot switch. */
  control?: SessionControl;
  send: (text: string, runId?: string, images?: ImageInput[], uuid?: string) => void;
  /** Adds a message to the conversation without starting a turn. */
  append?: (text: string, uuid?: string) => void;
  interrupt: () => Promise<void>;
  /** Stops one subagent by its task id (D5); absent on agents that cannot. */
  stopTask?: (taskId: string) => Promise<void>;
  close: () => void;
  sessionId: string | null;
  /** True once the agent has stopped; sends to it throw. */
  isClosed?: boolean;
};

export type HubOptions = {
  /** Pixel diff of two shown screens for the compare view; absent when no browser is wired. */
  diffScreens?: (before: string, after: string, width?: number) => Promise<ScreenDiffResult>;
  /** Crops drawn boxes out of a shot of a shown screen (show_screen's crops); absent: notes go as text. */
  cropScreen?: (file: string, shapes: NonNullable<ScreenResult["drawings"]>) => Promise<{ drawings: NonNullable<ScreenResult["drawings"]>; images: string[]; error?: string }>;
  /** The screen frame's CSS, for the session export; absent when the web app is not built. */
  frameCss?: () => string;
  files: SessionFiles;
  context: SessionContext;
  screenUrl: (id: string) => string;
  /** AG-UI thread id; the Agent's translators use the same one. */
  threadId?: string;
  onClientsChanged?: (n: number) => void;
  onBusyChanged?: (busy: boolean) => void;
  onHandover?: (h: Handover) => void;
  /**
   * Opens the Claude desktop app's `claude://resume` link on a hand-over to the app; resolves whether
   * the OS took it. Absent: the page offers the link and the terminal command only.
   */
  openApp?: (url: string) => Promise<boolean>;
  /** Which session Back hands over when vc runs a copy (context.origin set); default "original". */
  backTo?: BackTo;
  /**
   * The desktop link that opens the session vc was started from where it already is (appContinueUrl),
   * used while that session is the origin; absent: appResumeUrl.
   */
  originApp?: { sessionId: string; url: string } | null;
  /** Past sessions for the History panel. */
  history?: {
    list: () => Promise<SessionSummary[]>;
    preview: (sessionId: string) => Promise<{ cwd: string; messages: UIMessage[] }>;
    /** Listed sessions whose conversation mentions the words. */
    search?: (query: string) => Promise<SessionMatch[]>;
  };
  /** Stop this session and start another: a fork of a past session, or a fresh one in the current folder. */
  onSwitch?: (target: SwitchTarget) => Promise<void>;
  /** Runs `! <cmd>` commands; the real shell by default. */
  shell?: ShellFn;
  /** Reads the HEAD commit of a folder for the decision log; git by default. */
  headSha?: (cwd: string) => Promise<string | null>;
  /** The repository top folder for decision records; git by default. */
  repoRoot?: (cwd: string) => Promise<string>;
  /** The model, effort and mode the first session starts with (null: the user's settings). */
  settings?: { model?: string | null; effort?: EffortLevel | null; mode?: string | null };
  graceMs?: number;
  clock?: Clock;
};

export type SwitchTarget =
  | { kind: "fork"; sessionId: string }
  | { kind: "new" }
  /** Continue this session cut just before one of the user's messages; `before` is the chat up to there. */
  | { kind: "rewind"; sessionId: string; messageId: string; fromEnd: number; text: string; before: UIMessage[] }
  /** Start Claude Code again on the same session, in place (after it stopped); `before` is the chat so far. */
  | { kind: "resume"; sessionId: string; before: UIMessage[] };
