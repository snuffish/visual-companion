import type { StreamChunk, UIMessage } from "@tanstack/ai";
import type { SubscribeConnectionAdapter } from "@tanstack/ai-react";
import type { ClientMsg, ImageInput } from "../../shared/protocol";

/** The text of the last user message useChat hands to send(). */
export function lastUserText(messages: ReadonlyArray<unknown>): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as UIMessage;
    if (m?.role !== "user") continue;
    return m.parts.map((p) => (p.type === "text" ? p.content : "")).join("");
  }
  return "";
}

/** The pasted images of the last user message, as base64 with their type. */
export function lastUserImages(messages: ReadonlyArray<unknown>): ImageInput[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as UIMessage;
    if (m?.role !== "user") continue;
    return m.parts.flatMap((p) => (p.type === "image" && p.source.type === "data" ? [{ mimeType: p.source.mimeType, data: p.source.value }] : []));
  }
  return [];
}

/**
 * useChat's connection over the app's WebSocket. The server pushes every chunk of every run, from
 * any tab, so this is a subscribe/send adapter: subscribe() yields what push() received, send()
 * posts the composer text with the run id useChat made.
 * Chunks that arrive before subscribe() (the hello snapshot) wait in the queue.
 */
export class ChatConnection implements SubscribeConnectionAdapter {
  private queue: StreamChunk[] = [];
  private wake: (() => void) | null = null;

  constructor(private post: (m: ClientMsg) => void) {}

  push(chunk: unknown): void {
    this.queue.push(chunk as StreamChunk);
    this.wake?.();
  }

  subscribe = (signal?: AbortSignal): AsyncIterable<StreamChunk> => {
    const self = this;
    return {
      async *[Symbol.asyncIterator]() {
        const onAbort = () => self.wake?.();
        signal?.addEventListener("abort", onAbort);
        try {
          while (!signal?.aborted) {
            const next = self.queue.shift();
            if (next !== undefined) {
              yield next;
              continue;
            }
            await new Promise<void>((r) => (self.wake = r));
            self.wake = null;
          }
        } finally {
          signal?.removeEventListener("abort", onAbort);
        }
      },
    };
  };

  send: SubscribeConnectionAdapter["send"] = async (messages, _data, _signal, runContext) => {
    const images = lastUserImages(messages);
    this.post({ type: "send", text: lastUserText(messages), runId: runContext.runId, ...(images.length ? { images } : {}) });
  };
}
