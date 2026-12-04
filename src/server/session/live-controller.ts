import type { ClientMsg, LiveCard } from "../../shared/protocol.js";
import { checkLiveUrl, loopbackKey } from "../live/live-proxy.js";
import { replyError, type HubCore } from "./hub-core.js";
import type { Client } from "./hub-types.js";

/** What the Live pane needs from the live port and the app (wired in main once the server listens). */
export type LiveDeps = {
  proxy: { setTarget: (url: URL | null) => void; frameUrl: (url: URL) => string; readonly origin: string };
  /** vc's own ports: never opened. */
  reservedPorts: () => number[];
  /** Approval card for a new origin; true when the user allows it. */
  askOrigin: (origin: string) => Promise<boolean>;
};

export type LiveOpened = { status: "opened"; url: string; origin: string; note: string };

/**
 * The Live pane: one local app at a time, served through the live port. Claude opens one with
 * open_live, the user by typing a URL. Each origin is approved once per run: on a card when Claude
 * asks, by the typing itself when the user does.
 */
export class LiveController {
  private card: LiveCard | null = null;
  private rev = 0;
  private deps: LiveDeps | null = null;
  /** Origins (localhost and 127.0.0.1 alike) the user allowed in this run. */
  private approved = new Set<string>();

  constructor(private hub: HubCore) {}

  configure(deps: LiveDeps): void {
    this.deps = deps;
  }

  current(): LiveCard | null {
    return this.card;
  }

  /** Checks `raw`, asks for its origin when Claude opened it, then points the live port at it. */
  async open(raw: unknown, by: LiveCard["by"]): Promise<LiveOpened> {
    const deps = this.deps;
    if (!deps) throw new Error("The Live pane is not available here.");
    if (typeof raw !== "string" || raw.length > 2000) throw new Error("url must be a string of at most 2000 characters");
    const url = checkLiveUrl(raw.trim(), deps.reservedPorts());
    const key = loopbackKey(url);
    if (!this.approved.has(key)) {
      if (by === "claude" && !(await deps.askOrigin(url.origin))) throw new Error(`The user did not allow ${url.origin} in the Live pane.`);
      this.approved.add(key);
    }
    deps.proxy.setTarget(url);
    this.card = { url: deps.proxy.frameUrl(url), target: url.href, origin: url.origin, rev: ++this.rev, by };
    this.hub.broadcast({ type: "live", live: this.card });
    return {
      status: "opened",
      url: url.href,
      origin: url.origin,
      note: "The app is open in the user's Live pane. Their notes on it reach you later as a chat message.",
    };
  }

  close(): void {
    if (!this.card) return;
    this.deps?.proxy.setTarget(null);
    this.card = null;
    this.hub.broadcast({ type: "live", live: null });
  }

  handle(client: Client, msg: Extract<ClientMsg, { type: "open-live" | "close-live" }>): void {
    if (msg.type === "close-live") return this.close();
    this.open(msg.url, "user").catch((e) => replyError(client, e));
  }
}
