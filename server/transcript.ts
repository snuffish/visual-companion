import { StreamProcessor, type StreamChunk, type UIMessage } from "@tanstack/ai";
import { NOTICE_FLAG } from "./protocol.js";

const MESSAGE_LIMIT = 500;

/**
 * The chat transcript of the app session, built by the same state machine the browser runs.
 * Every tab starts from `snapshot()` and then applies the live chunks.
 */
export class Transcript {
  private proc = new StreamProcessor();
  private noticeSeq = 0;

  addUser(text: string): void {
    this.proc.addUserMessage(text);
    this.proc.prepareAssistantMessage();
    this.trim();
  }

  addChunk(chunk: StreamChunk): void {
    this.proc.processChunk(chunk);
  }

  /** Notices are system messages, so a snapshot keeps them in transcript order. */
  addNotice(text: string): void {
    this.proc.setMessages([
      ...this.proc.getMessages(),
      {
        id: `notice-${++this.noticeSeq}`,
        role: "system",
        parts: [{ type: "text", content: text }],
        createdAt: new Date(),
        metadata: { [NOTICE_FLAG]: true },
      } as UIMessage,
    ]);
    this.trim();
  }

  /** Plain JSON, safe to send over the WebSocket. */
  snapshot(): unknown[] {
    return JSON.parse(JSON.stringify(this.proc.getMessages())) as unknown[];
  }

  private trim(): void {
    const all = this.proc.getMessages();
    if (all.length > MESSAGE_LIMIT) this.proc.setMessages(all.slice(all.length - MESSAGE_LIMIT));
  }
}
