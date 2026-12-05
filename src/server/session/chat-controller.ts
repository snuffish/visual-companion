import { randomUUID } from "node:crypto";
import { EventType, type StreamChunk } from "@tanstack/ai";
import { CAPS, type ClientMsg, type ImageInput } from "../../shared/protocol.js";
import { STOPPED_CODE } from "../agent/agui.js";
import { bashContext, runShell } from "../agent/bash.js";
import { checkImages, checkMessage } from "./caps.js";
import { AGENT_STOPPED, replyError, type HubCore } from "./hub-core.js";
import type { Client } from "./hub-types.js";

/** A client-made run id is echoed on the wire, so it must be a short plain token. */
const RUN_ID = /^[A-Za-z0-9_.:-]{1,100}$/;

/** Claude Code's wording when the server rejects CLAUDE_CODE_OAUTH_TOKEN (seen 2026-12-03, and spike P1 for a bogus token). */
export const TOKEN_REJECTED = /Not logged in|OAuth access token is invalid|OAuth token has (been revoked|expired)/i;
export const TOKEN_REJECTED_NOTICE =
  "Claude rejected the token in ~/.claude/settings.api-key.json. Run `claude setup-token`, save the new token there, then restart vc.";

const NO_AGENT = "Answer the card about this folder's settings first.";

/** The chat side of the Hub: the user's messages, `! <cmd>` runs, and the agent's chunks. */
export class ChatController {
  /** The `! <cmd>` running now; Stop aborts it. */
  private bashRun: AbortController | null = null;

  constructor(private hub: HubCore) {}

  send(client: Client, msg: Extract<ClientMsg, { type: "send" }>): void {
    const images = checkImages(msg.images);
    if (!images.ok) return client.send({ type: "error", message: images.error });
    const checked = checkMessage(msg.text, images.value.length > 0);
    if (!checked.ok) return client.send({ type: "error", message: checked.error });
    const agent = this.hub.agent();
    if (!agent) return client.send({ type: "error", message: NO_AGENT });
    if (agent.isClosed) return client.send({ type: "error", message: AGENT_STOPPED });
    this.submit(checked.value, typeof msg.runId === "string" && RUN_ID.test(msg.runId) ? msg.runId : undefined, images.value);
  }

  /** The user's message: into the transcript, to every tab, then to the agent, under one uuid. */
  submit(text: string, runId?: string, images: ImageInput[] = []): void {
    const agent = this.hub.agent();
    if (!agent) throw new Error("no agent");
    const id = randomUUID();
    // Send first: it throws on a closed agent, and nothing may be added then. Chunks reach onAgentChunk
    // only after a promise hop (Agent.runTurn), so the user message below is still in the transcript first.
    agent.send(text, runId, images, id);
    this.hub.transcript().addUser(text, images, id);
    this.hub.broadcastSnapshot();
    this.hub.setBusy(true);
  }

  bash(client: Client, msg: Extract<ClientMsg, { type: "bash" }>): void {
    const checked = checkMessage(msg.command, false);
    if (!checked.ok) return client.send({ type: "error", message: checked.error });
    const agent = this.hub.agent();
    if (!agent) return client.send({ type: "error", message: NO_AGENT });
    if (agent.isClosed) return client.send({ type: "error", message: AGENT_STOPPED });
    if (this.hub.busy()) return client.send({ type: "error", message: "Wait for Claude to finish, or stop the turn, before running a command." });
    void this.runBash(checked.value.trim()).catch((e) => replyError(client, e));
  }

  /** Stops a running `! <cmd>`; false when none runs. */
  abortBash(): boolean {
    if (!this.bashRun) return false;
    this.bashRun.abort();
    return true;
  }

  /** Runs a `! <cmd>` in the session folder; the command and its output join the conversation without a turn. */
  async runBash(command: string): Promise<void> {
    const agent = this.hub.agent();
    if (!agent) throw new Error("no agent");
    const thread = this.hub.threadId();
    const id = randomUUID();
    const ctl = new AbortController();
    this.bashRun = ctl;
    this.hub.transcript().addBashCommand(command, id);
    this.hub.broadcastSnapshot();
    this.hub.setBusy(true);
    try {
      const { shell, context } = this.hub.opts;
      const result = await (shell ?? runShell)(command, context.cwd, ctl.signal);
      // A switch while it ran: the result belongs to a session that is gone.
      if (thread !== this.hub.threadId()) return;
      this.hub.transcript().addBashOutput(result);
      this.hub.broadcastSnapshot();
      if (this.hub.agent() === agent) agent.append?.(bashContext(result), id);
    } finally {
      if (this.bashRun === ctl) {
        this.bashRun = null;
        if (thread === this.hub.threadId()) this.hub.setBusy(false);
      }
    }
  }

  /** One AG-UI chunk from the agent: into the transcript and out to every tab. */
  onChunk(chunk: StreamChunk): void {
    const capped = capResult(chunk);
    this.hub.transcript().addChunk(capped);
    this.hub.broadcast({ type: "agui", chunk: capped });
    if (capped.type === EventType.RUN_ERROR) this.onRunError(capped);
  }

  private onRunError(chunk: Extract<StreamChunk, { type: "RUN_ERROR" }>): void {
    const code = (chunk as { code?: string }).code;
    // The agent stopping has its own notice (onExit, onAuthFailed).
    if (code === "agent_stopped") return;
    const text = String((chunk as { message?: unknown }).message ?? "").trim();
    if (TOKEN_REJECTED.test(text)) {
      // accountInfo() only reports which credential is configured; the server's verdict arrives here.
      this.hub.setAuth("failed", TOKEN_REJECTED_NOTICE);
      this.hub.notice(TOKEN_REJECTED_NOTICE);
    } else if (code === STOPPED_CODE) this.hub.notice("Stopped.");
    else this.hub.notice(text ? `The turn ended with an error: ${text}` : "The turn ended with an error.");
  }
}

/** Tool results now reach every tab and the snapshot, so they get the same cap as other input. */
function capResult(chunk: StreamChunk): StreamChunk {
  if (chunk.type !== EventType.TOOL_CALL_RESULT) return chunk;
  const content = (chunk as { content?: unknown }).content;
  if (typeof content !== "string" || content.length <= CAPS.value) return chunk;
  return { ...chunk, content: content.slice(0, CAPS.value) + "…" } as StreamChunk;
}
