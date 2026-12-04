import type { ClientMsg, ServerMsg } from "../../server/protocol";

const MIN_RECONNECT_MS = 500;
const MAX_RECONNECT_MS = 30_000;
/** Messages kept while offline; past this, new ones are refused rather than piling up. */
export const OUTBOX_MAX = 100;

/** What happened to messages typed while offline. */
export type Dropped = { reason: "session-changed" | "outbox-full"; count: number };

type Queued = { msg: ClientMsg; thread: string | null };

/**
 * WebSocket to the app server with backoff reconnect (helper.js:77-119). The cookie carries the key.
 * Messages sent while offline wait for the next hello, and go out only if the session is still the one
 * they were typed in: another tab may have switched sessions in the meantime.
 */
export class Connection {
  private ws: WebSocket | null = null;
  private delay = MIN_RECONNECT_MS;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** close() was called: never reconnect. */
  private stopped = false;
  /** The server said this session stopped (or was handed over): no reconnect until a hello says it runs again. */
  private serverStopped = false;
  private outbox: Queued[] = [];
  /** Thread of the last hello; null until the first one. */
  private thread: string | null = null;
  /** Ready once this socket's hello has arrived: until then sends are queued. */
  private ready = false;
  private failures = 0;

  constructor(
    private onMessage: (m: ServerMsg) => void,
    /** `failures` counts reconnect attempts in a row that did not open. */
    private onState: (connected: boolean, failures: number) => void,
    private onDropped: (d: Dropped) => void = () => {},
    private random: () => number = Math.random,
  ) {}

  open(): void {
    if (this.stopped) return;
    const ws = new WebSocket(`ws://${location.host}/ws`);
    this.ws = ws;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.delay = MIN_RECONNECT_MS;
      this.failures = 0;
      this.onState(true, 0);
    };
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      // `vc --dev` rebuilt the app or the screen runtime: load the new code. The server replays the session on reconnect.
      if (m.type === "dev-reload") return void location.reload();
      if (m.type === "handover" || m.type === "server-stopped") this.serverStopped = true;
      // Resume or a new session after Claude Code stopped: the page is live again.
      else if (m.type === "hello") this.serverStopped = m.stopped === true;
      this.onMessage(m);
      if (m.type === "hello") this.hello(ws, m.threadId);
    };
    ws.onclose = () => {
      this.ws = null;
      this.ready = false;
      if (!opened) this.failures += 1;
      this.onState(false, this.failures);
      if (this.stopped || this.serverStopped) return;
      // ±25% jitter so tabs that lost the server together do not retry in lockstep.
      const wait = Math.round(this.delay * (0.75 + this.random() * 0.5));
      this.timer = setTimeout(() => this.open(), wait);
      this.delay = Math.min(this.delay * 2, MAX_RECONNECT_MS);
    };
    ws.onerror = () => ws.close();
  }

  send(m: ClientMsg): void {
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(m));
      return;
    }
    if (this.outbox.length >= OUTBOX_MAX) {
      this.onDropped({ reason: "outbox-full", count: 1 });
      return;
    }
    this.outbox.push({ msg: m, thread: this.thread });
  }

  close(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
  }

  private hello(ws: WebSocket, threadId: string): void {
    this.thread = threadId;
    this.ready = true;
    const queued = this.outbox.splice(0);
    const stale = queued.filter((q) => q.thread !== null && q.thread !== threadId);
    for (const q of queued) if (!stale.includes(q)) ws.send(JSON.stringify(q.msg));
    if (stale.length) this.onDropped({ reason: "session-changed", count: stale.length });
  }
}
