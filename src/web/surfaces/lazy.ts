import type { ActionPayload } from "@a2ui/web_core";
import type { ServerMsg } from "../../shared/protocol";
import type { SurfaceStore } from "./surface-store";

/**
 * Loads the A2UI code (Lit, the core, the renderer: about as large as the rest of the app) only once a
 * surface arrives, then feeds it the socket's surface messages in the order they came.
 */
export class LazySurfaces {
  private chain: Promise<SurfaceStore> | null = null;

  constructor(
    private onAction: (action: ActionPayload) => void,
    /** Called once, when the store is ready: the app can render the surfaces pane from then on. */
    private onReady: (store: SurfaceStore) => void,
  ) {}

  handle(m: ServerMsg): void {
    if (m.type === "hello") {
      // A hello without surfaces loads nothing; once loaded, it still clears what the tab had.
      if (this.chain || m.surfaces?.length) this.then((s) => s.load(m.surfaces ?? []));
    } else if (m.type === "surface") this.then((s) => s.apply(m.surface.id, m.messages, m.reset));
    else if (m.type === "surface-closed" && this.chain) this.then((s) => s.drop(m.id));
  }

  private then(f: (s: SurfaceStore) => void): void {
    this.chain ??= import("./surface-store").then(({ SurfaceStore }) => {
      const store = new SurfaceStore((a) => this.onAction(a));
      this.onReady(store);
      return store;
    });
    this.chain = this.chain.then((s) => {
      try {
        f(s);
      } catch (e) {
        console.warn("vc surface:", e);
      }
      return s;
    });
  }
}
