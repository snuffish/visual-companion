import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentSdkMessage } from "@tanstack/ai-claude-code";

/**
 * The translator declares a structural subset of the SDK's messages. SDKMessage has members
 * outside that subset (e.g. api_retry); the translator ignores unknown types at runtime, so one
 * narrow cast lives here.
 */
export function toAgentSdk(msg: SDKMessage): AgentSdkMessage {
  return msg as unknown as AgentSdkMessage;
}

type ResultMsg = Extract<SDKMessage, { type: "result" }>;

/** The error text of a failed result: `result` on an is_error success, else the joined `errors`. */
export function resultErrorText(msg: ResultMsg): string {
  if ("result" in msg && typeof msg.result === "string") return msg.result.trim();
  if ("errors" in msg && Array.isArray(msg.errors)) return msg.errors.map((e) => String(e).trim()).filter(Boolean).join("; ");
  return "";
}

/** Code the translator gives a RUN_ERROR when the user interrupted the turn. */
export const STOPPED_CODE = "error_during_execution";
/** Code for an is_error result that the SDK reports as subtype success (e.g. a rejected token). */
export const FAILED_CODE = "error_result";

/**
 * The translator ends a `success` or `error_max_turns` result with RUN_FINISHED, but the SDK also
 * reports failures under those subtypes with `is_error`. Turn those into a result the translator
 * reports as RUN_ERROR, carrying the error text. An interrupt keeps its subtype.
 */
export function normalizeResult(msg: SDKMessage): SDKMessage {
  if (msg.type !== "result" || !msg.is_error || msg.subtype === STOPPED_CODE) return msg;
  const text = resultErrorText(msg) || msg.subtype;
  return { ...msg, subtype: FAILED_CODE, errors: [text] } as unknown as SDKMessage;
}

/** A push queue that is an async iterable: the SDK pump pushes, a translator reads. */
export class Channel<T> implements AsyncIterable<T> {
  private items: T[] = [];
  private waiter: (() => void) | null = null;
  private ended = false;
  private error: Error | null = null;

  push(item: T): void {
    if (this.ended) return;
    this.items.push(item);
    this.wake();
  }

  end(): void {
    this.ended = true;
    this.wake();
  }

  /** Ends the stream; the reader's loop throws `error` once the queue is empty. */
  fail(error: Error): void {
    this.error = error;
    this.end();
  }

  private wake(): void {
    const w = this.waiter;
    this.waiter = null;
    w?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    for (;;) {
      const next = this.items.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (this.error) throw this.error;
      if (this.ended) return;
      await new Promise<void>((r) => (this.waiter = r));
    }
  }
}
