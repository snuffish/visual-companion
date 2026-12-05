import type { Clock } from "../cli/lifecycle.js";
import type { AuthState, ImageInput, ServerMsg } from "../../shared/protocol.js";
import type { Transcript } from "../agent/transcript.js";
import type { AgentLike, Client, HubOptions } from "./hub-types.js";

/** What the Hub's controllers (screens, settings, session switching) may read and do on it. */
export type HubCore = {
  readonly opts: HubOptions;
  readonly clock: Clock;
  agent: () => AgentLike | null;
  busy: () => boolean;
  stopped: () => boolean;
  broadcast: (msg: ServerMsg) => void;
  /** A hello to every tab: after the screens or the session changed wholesale. */
  rehello: () => void;
  notice: (text: string) => void;
  submit: (text: string, runId?: string, images?: ImageInput[]) => void;
  /** Usage's model, for the effort levels of Default. */
  usageModel: () => string | null;
  /** The current chat log; a session switch replaces it. */
  transcript: () => Transcript;
  /** Every tab replaces its messages with the current transcript. */
  broadcastSnapshot: () => void;
  setBusy: (busy: boolean) => void;
  setAuth: (auth: AuthState, error?: string) => void;
  /** Changes on a session switch. */
  threadId: () => string;
};

export const AGENT_STOPPED = "Claude Code has stopped. Start a new session or open one from History.";

/** Sends `e`'s message to the tab that asked. */
export const replyError = (client: Client, e: unknown) => client.send({ type: "error", message: (e as Error).message });
