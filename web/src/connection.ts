import type { ClientMsg, ServerMsg } from "../../server/protocol";

const MIN_RECONNECT_MS = 500;
const MAX_RECONNECT_MS = 30_000;

/** WebSocket to the app server with backoff reconnect (helper.js:77-119). The cookie carries the key. */
export class Connection {
  private ws: WebSocket | null = null;
  private delay = MIN_RECONNECT_MS;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private outbox: ClientMsg[] = [];

  constructor(
    private onMessage: (m: ServerMsg) => void,
    private onState: (connected: boolean) => void,
  ) {}

  open(): void {
    if (this.stopped) return;
    const ws = new WebSocket(`ws://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.delay = MIN_RECONNECT_MS;
      this.onState(true);
      for (const m of this.outbox.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m.type === "handover" || m.type === "server-stopped") this.stopped = true;
      this.onMessage(m);
    };
    ws.onclose = () => {
      this.ws = null;
      this.onState(false);
      if (this.stopped) return;
      this.timer = setTimeout(() => this.open(), this.delay);
      this.delay = Math.min(this.delay * 2, MAX_RECONNECT_MS);
    };
    ws.onerror = () => ws.close();
  }

  send(m: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else this.outbox.push(m);
  }

  close(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
  }
}
