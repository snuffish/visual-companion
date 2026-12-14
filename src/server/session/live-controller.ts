import { CAPS, type ClientMsg, type ImageInput, type LiveCard, type LiveWhyRecord } from "../../shared/protocol.js";
import { repoRoot } from "../decisions/decision-record.js";
import { liveWhyBySource, liveWhyCandidates } from "../decisions/live-why.js";
import { checkAnnotation, LIVE_MAX_ANNOTATIONS, type LiveAnnotation, type LiveDrawing } from "../../shared/live-protocol.js";
import { checkLiveUrl, loopbackKey, type RouteGate } from "../live/live-proxy.js";
import { LIVE_MAX_CROPS, liveNotesText } from "../live/live-notes.js";
import type { CroppedDrawings } from "../screens/drawings.js";
import { checkImages } from "./caps.js";
import { AGENT_STOPPED, replyError, type HubCore } from "./hub-core.js";
import type { Client } from "./hub-types.js";

/** What the Live pane needs from the live port and the app (wired in main once the server listens). */
export type LiveDeps = {
  proxy: { setTarget: (url: URL | null) => void; frameUrl: (url: URL) => string; readonly origin: string; setRouteGate?: (gate: RouteGate | null) => void };
  /** vc's own ports: never opened. */
  reservedPorts: () => number[];
  /** Approval card for a new origin; true when the user allows it. */
  askOrigin: (origin: string) => Promise<boolean>;
  /** Approval card for another local server the open app calls (its API); askOrigin when absent. */
  askRoute?: (origin: string) => Promise<boolean>;
  /** Crops drawn areas out of a full-page shot of `url` (the app's own URL); absent: no images. */
  crop?: (url: string, shapes: LiveDrawing[]) => Promise<CroppedDrawings>;
};

export type LiveOpened = { status: "opened"; url: string; origin: string; note: string };

/**
 * The Live pane: one local app at a time, served through the live port. Claude opens one with
 * open_live, the user by typing a URL. Each origin is approved once per run: on a card when Claude
 * asks, by the typing itself when the user does. Another local server the app calls (its API) is
 * routed through the live port once the user allows its origin on a card; a refusal holds until the
 * app is opened again, so a page that keeps calling does not ask again. The two approvals are apart:
 * a routed origin still asks on a card when Claude opens it.
 */
export class LiveController {
  private card: LiveCard | null = null;
  private rev = 0;
  private deps: LiveDeps | null = null;
  /** Origins (localhost and 127.0.0.1 alike) the user allowed to open in the pane in this run. */
  private framed = new Set<string>();
  /**
   * Origins the user allowed the open app to call through the live port in this run. Kept apart from
   * `framed`: allowing an app's API as a route does not let Claude open that origin without a card.
   */
  private routed = new Set<string>();
  /** Routed origins the user refused since the app was last opened. */
  private refused = new Set<string>();
  /** One card per routed origin, however many calls wait on it. */
  private asking = new Map<string, Promise<boolean>>();

  constructor(private hub: HubCore) {}

  configure(deps: LiveDeps): void {
    this.deps = deps;
    deps.proxy.setRouteGate?.((origin) => this.allowRoute(origin));
  }

  /** May the open app reach `origin` through the live port? Asks once per origin. */
  private allowRoute(origin: URL): Promise<boolean> {
    const deps = this.deps;
    const key = loopbackKey(origin);
    if (!deps || !this.card) return Promise.resolve(false);
    if (this.routed.has(key)) return Promise.resolve(true);
    if (this.refused.has(key)) return Promise.resolve(false);
    let answer = this.asking.get(key);
    if (!answer) {
      answer = (deps.askRoute ?? deps.askOrigin)(origin.origin)
        .catch(() => false)
        .then((ok) => {
          (ok ? this.routed : this.refused).add(key);
          this.asking.delete(key);
          return ok;
        });
      this.asking.set(key, answer);
    }
    return answer;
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
    if (!this.framed.has(key)) {
      if (by === "claude" && !(await deps.askOrigin(url.origin))) throw new Error(`The user did not allow ${url.origin} in the Live pane.`);
      this.framed.add(key);
    }
    deps.proxy.setTarget(url);
    this.refused.clear();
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

  /** live-why answers by page load, file and line: a page load asks each once. */
  private whyCache = new Map<string, Promise<{ records: LiveWhyRecord[]; note: string | null }>>();
  /** One blame at a time. */
  private whyTail: Promise<unknown> = Promise.resolve();

  /**
   * "Why is this here?" for a picked element (D7): by its source hint, or the rows with a selector for
   * the frame to test. Never blocks the pick: an error answers with no records and a note.
   */
  private async why(client: Client, msg: Extract<ClientMsg, { type: "live-why" }>): Promise<void> {
    const pick = typeof msg.pick === "string" ? msg.pick.slice(0, 100) : "";
    const load = typeof msg.load === "string" ? msg.load.slice(0, 100) : "";
    if (!pick) return;
    const reply = (via: "source" | "selector", records: LiveWhyRecord[], note: string | null) => client.send({ type: "live-why-result", pick, via, records, note });
    const { repoRoot: find, context } = this.hub.opts;
    let root: string;
    try {
      root = await (find ?? repoRoot)(context.cwd);
    } catch {
      return reply("source", [], "The session folder is not in a git repository, so it has no decision records.");
    }
    const src = msg.source;
    if (src && typeof src.file === "string" && src.file && src.file.length <= 500) {
      const line = typeof src.line === "number" && Number.isInteger(src.line) && src.line > 0 ? src.line : undefined;
      const key = `${load}\n${src.file}\n${line ?? ""}`;
      let answer = this.whyCache.get(key);
      if (!answer) {
        answer = this.whyTail.then(() => liveWhyBySource(root, context.cwd, { file: src.file, ...(line ? { line } : {}) }));
        this.whyTail = answer.catch(() => undefined);
        this.whyCache.set(key, answer);
        if (this.whyCache.size > 200) this.whyCache.delete(this.whyCache.keys().next().value!);
      }
      try {
        const r = await answer;
        return reply("source", r.records, r.note);
      } catch (e) {
        this.whyCache.delete(key);
        return reply("source", [], `Could not look up the records: ${(e as Error).message}`);
      }
    }
    try {
      reply("selector", liveWhyCandidates(root), null);
    } catch (e) {
      reply("selector", [], `Could not read the records: ${(e as Error).message}`);
    }
  }

  handle(client: Client, msg: Extract<ClientMsg, { type: "open-live" | "close-live" | "live-submit" | "live-why" }>): void {
    if (msg.type === "live-why") return void this.why(client, msg);
    if (msg.type === "close-live") return this.close();
    if (msg.type === "live-submit") return void this.submit(client, msg).catch((e) => replyError(client, e));
    this.open(msg.url, "user").catch((e) => replyError(client, e));
  }

  /**
   * Send to Claude from the Live pane: every annotation checked again (the frame is the user's app,
   * and its scripts can post too), each on the live origin; drawn areas cropped; then one chat
   * message through the same path as a screen shown with wait: false, so it works mid-turn.
   */
  private async submit(client: Client, msg: Extract<ClientMsg, { type: "live-submit" }>): Promise<void> {
    const card = this.card;
    const deps = this.deps;
    if (!card || !deps) throw new Error("No app is open in the Live pane.");
    const agent = this.hub.agent();
    if (!agent) throw new Error("Wait for Claude Code to start, then send.");
    if (agent.isClosed) throw new Error(AGENT_STOPPED);
    const message = typeof msg.message === "string" ? msg.message : "";
    if (message.length > CAPS.message) throw new Error(`the note is longer than ${CAPS.message} characters`);
    if (!Array.isArray(msg.annotations) || msg.annotations.length > LIVE_MAX_ANNOTATIONS) throw new Error(`send at most ${LIVE_MAX_ANNOTATIONS} notes at a time`);
    const items: LiveAnnotation[] = [];
    for (const raw of msg.annotations) {
      const a = checkAnnotation(raw);
      const url = a ? this.appUrl(a.url, card) : null;
      if (!a || !url) throw new Error("A note from the Live pane is malformed or from another page; nothing was sent.");
      items.push({ ...a, url });
    }
    if (!items.length && !message.trim()) throw new Error("Nothing to send: add a comment, a drawing or a pick, or type a note.");
    const pasted = checkImages(msg.images);
    if (!pasted.ok) throw new Error(pasted.error);

    // Drawn areas, cropped per page from a fresh full-page shot at the width they were drawn at.
    const images: ImageInput[] = [];
    const imageOf: (number | null)[] = items.map(() => null);
    let cropError: string | undefined;
    if (deps.crop) {
      const byUrl = new Map<string, number[]>();
      items.forEach((a, i) => {
        if (a.kind === "draw" && byUrl.size <= LIVE_MAX_CROPS) byUrl.set(a.url, [...(byUrl.get(a.url) ?? []), i]);
      });
      for (const [url, at] of byUrl) {
        const wanted = at.slice(0, LIVE_MAX_CROPS - images.length);
        if (!wanted.length) break;
        const shapes = wanted.map((i) => (items[i] as Extract<LiveAnnotation, { kind: "draw" }>).drawing);
        const c = await deps.crop(url, shapes).catch((e: Error) => ({ drawings: shapes, images: [] as string[], error: e.message }));
        if (c.error) cropError = c.error;
        // cropDrawings returns images only for the shapes that got one, in order; `image` marks them.
        let next = 0;
        c.drawings.forEach((d, k) => {
          if (!("image" in d) || next >= c.images.length) return;
          images.push({ mimeType: "image/png", data: c.images[next++]! });
          imageOf[wanted[k]!] = images.length;
        });
      }
    }
    if (this.card !== card) throw new Error("The app in the Live pane changed while sending; nothing was sent.");
    const text = liveNotesText(card.origin, items, message, imageOf, cropError);
    this.hub.opts.files.appendEvent({ type: "live-notes", origin: card.origin, notes: items.length, images: images.length, timestamp: Date.now() });
    this.hub.submit(text, undefined, [...images, ...pasted.value]);
    client.send({ type: "live-sent", count: items.length });
  }

  /** A frame URL on the live origin, as the app's own URL; null for any other origin. */
  private appUrl(frameUrl: string, card: LiveCard): string | null {
    try {
      const u = new URL(frameUrl);
      if (u.origin !== new URL(card.url).origin) return null;
      return card.origin + u.pathname + u.search + u.hash;
    } catch {
      return null;
    }
  }
}
