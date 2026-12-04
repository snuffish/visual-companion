export const IDLE_TIMEOUT_MS = 4 * 60 * 60 * 1000;

export type Clock = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
};

/**
 * Idle rule: stop after `timeoutMs` with no tab connected and no agent activity.
 * A connected tab or a running turn keeps the server alive.
 */
export class IdleWatch {
  private clients = 0;
  private busy = false;
  /** A `vc show` screen is waiting for the user: its caller is still there. */
  private waiting = false;
  private last: number;
  private timer: unknown = null;

  constructor(
    private onIdle: () => void,
    private timeoutMs = IDLE_TIMEOUT_MS,
    private clock: Clock = realClock,
  ) {
    this.last = clock.now();
    this.arm();
  }

  touch(): void {
    this.last = this.clock.now();
    this.arm();
  }

  setClients(n: number): void {
    this.clients = n;
    this.touch();
  }

  setBusy(busy: boolean): void {
    this.busy = busy;
    this.touch();
  }

  setWaiting(waiting: boolean): void {
    this.waiting = waiting;
    this.touch();
  }

  stop(): void {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  private arm(): void {
    this.stop();
    if (this.clients > 0 || this.busy || this.waiting) return;
    const left = Math.max(0, this.last + this.timeoutMs - this.clock.now());
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      if (this.clients === 0 && !this.busy && !this.waiting && this.clock.now() - this.last >= this.timeoutMs) this.onIdle();
      else this.arm();
    }, left);
  }
}

type Proc = Pick<NodeJS.Process, "once" | "on"> & { exitCode?: number | string | null | undefined };

/** SIGINT, SIGTERM and a crash all run `stop` once, which must kill the SDK child. */
export function installStopHandlers(proc: Proc, stop: (reason: string) => void): void {
  let done = false;
  const run = (reason: string) => {
    if (done) return;
    done = true;
    stop(reason);
  };
  proc.once("SIGINT", () => run("SIGINT"));
  proc.once("SIGTERM", () => run("SIGTERM"));
  // The void'd promises are fire-and-forget UI actions: log and keep running, do not stop the session.
  proc.on("unhandledRejection", (reason: unknown) => {
    process.stderr.write(`vc: unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}\n`);
  });
  proc.once("uncaughtException", (e: Error) => {
    run(`crash: ${e.message}`);
    proc.exitCode = 1;
  });
}
