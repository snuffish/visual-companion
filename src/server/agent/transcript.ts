import { StreamProcessor, type ContentPart, type StreamChunk, type UIMessage } from "@tanstack/ai";
import { BASH_FLAG, NOTICE_FLAG, type BashResult, type ImageInput } from "../../shared/protocol.js";

const MESSAGE_LIMIT = 500;

/**
 * The chat transcript of the app session, built by the same state machine the browser runs.
 * Every tab starts from `snapshot()` and then applies the live chunks.
 */
export class Transcript {
  private proc = new StreamProcessor();
  private noticeSeq = 0;

  /** `history` seeds the transcript with a past session's messages (a switch to that session). */
  constructor(history: UIMessage[] = []) {
    if (history.length) this.proc.setMessages(history);
  }

  /** Images come first, as the browser shows them above the text. `id` is the message's id in the stored session. */
  addUser(text: string, images: ImageInput[] = [], id?: string): void {
    if (!images.length) this.proc.addUserMessage(text, id);
    else {
      const parts: ContentPart[] = images.map((i) => ({ type: "image", source: { type: "data", value: i.data, mimeType: i.mimeType } }));
      if (text) parts.push({ type: "text", content: text });
      this.proc.addUserMessage(parts, id);
    }
    this.proc.prepareAssistantMessage();
    this.trim();
  }

  /** A `! <cmd>` run starts: the command shows as the user's message. */
  addBashCommand(command: string, id?: string): void {
    this.proc.addUserMessage(`! ${command}`, id);
    this.trim();
  }

  /** Its output, as a system message under the command. */
  addBashOutput(result: BashResult): void {
    this.proc.setMessages([
      ...this.proc.getMessages(),
      {
        id: `bash-${++this.noticeSeq}`,
        role: "system",
        parts: [{ type: "text", content: result.output }],
        createdAt: new Date(),
        metadata: { [BASH_FLAG]: result },
      } as UIMessage,
    ]);
    this.trim();
  }

  /** A user message and the messages before it, for a rewind; null when it is not in the transcript. */
  rewindTo(id: string): { message: UIMessage; before: UIMessage[]; fromEnd: number } | null {
    const all = this.proc.getMessages();
    const i = all.findIndex((m) => m.id === id && m.role === "user");
    if (i < 0) return null;
    const copy = structuredClone(all);
    const fromEnd = all.slice(i + 1).filter((m) => m.role === "user").length;
    return { message: copy[i]!, before: copy.slice(0, i), fromEnd };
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

  /** The text of the last assistant message that has any, for Back's hand-back note; null when there is none. */
  lastAssistantText(): string | null {
    const all = this.proc.getMessages();
    for (let i = all.length - 1; i >= 0; i--) {
      const m = all[i]!;
      if (m.role !== "assistant") continue;
      const text = m.parts
        .map((p) => (p.type === "text" ? p.content : ""))
        .join("")
        .trim();
      if (text) return text;
    }
    return null;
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
