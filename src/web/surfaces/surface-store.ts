import { MessageProcessor, type ActionPayload, type ProcessableMessage, type SurfaceModel } from "@a2ui/web_core";
import type { SurfaceLog } from "../../shared/protocol";
import { vcCatalog } from "./catalog";

type Listener = () => void;

/**
 * The tab's A2UI state: one MessageProcessor for every surface the server sent, fed from the socket.
 * The server checked each message already, so a failure here is logged, not shown. User input lives
 * in each surface's data model; an action hands it to `onAction` with its context resolved.
 */
export class SurfaceStore {
  private processor: MessageProcessor;
  private listeners = new Set<Listener>();
  private version = 0;

  constructor(private onAction: (action: ActionPayload) => void) {
    this.processor = new MessageProcessor([vcCatalog()], (a) => this.onAction(a), { reportErrorsOnly: true, errorHandler: (e) => console.warn("vc surface:", e) });
  }

  /** A hello: the server's surfaces replace the tab's, so a reconnect shows what the server has. */
  load(logs: SurfaceLog[]): void {
    for (const id of [...this.processor.getSurfaces().keys()]) this.delete(id);
    for (const log of logs) this.feed(log.messages);
    this.changed();
  }

  /** One surface's messages: `reset` drops that surface first (shown again under its id). */
  apply(id: string, messages: unknown[], reset: boolean): void {
    if (reset) this.delete(id);
    this.feed(messages);
    this.changed();
  }

  drop(id: string): void {
    this.delete(id);
    this.changed();
  }

  surface(id: string): SurfaceModel<any> | undefined {
    return this.processor.getSurface(id);
  }

  /** Bumped each time `id` is made anew (a reset or a hello): the view mounts a fresh renderer for it. */
  generation(id: string): number {
    return this.generations.get(id) ?? 0;
  }
  private generations = new Map<string, number>();

  /** For useSyncExternalStore: bumped on every change. */
  snapshot = () => this.version;
  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  dispose(): void {
    this.processor.dispose();
    this.listeners.clear();
  }

  private feed(messages: unknown[]): void {
    this.processor.processMessages(messages as ProcessableMessage[]);
  }

  private delete(id: string): void {
    this.generations.set(id, this.generation(id) + 1);
    if (this.processor.getSurface(id)) this.processor.processMessages({ version: "1.0", deleteSurface: { surfaceId: id } } as ProcessableMessage);
  }

  private changed(): void {
    this.version++;
    for (const l of this.listeners) l();
  }
}
