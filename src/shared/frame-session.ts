import { DRAW_TOOLS, exclusiveModes, type DrawTool, type FrameMode, type FrameMsg, type ParentMsg, type ScreenState, type TokenInfo } from "./frame-protocol.js";

/**
 * The parent's side of one screen frame: what it last reported, the modes it is in, the unsent work kept
 * so a reload does not lose it, and asking it for its state. The pane, the compare view and a `vc mcp`
 * card all hold one; they differ only in how messages travel (`FrameTransport`) and where a draft is
 * kept (`DraftStore`). No DOM here, so every rule is tested with a fake transport and a fake store.
 */

/** What Send collects: the picks, and the combined markup when the user looked at a mixed pick combined. */
export type Collected = ScreenState & { combined?: string };

/** What the user did on a waiting screen so far, kept so a reload of the tab does not lose it. */
export type ScreenDraft = { state: ScreenState; note: string };

/** How messages reach the frame and come back; the messages heard are already checked as the frame's. */
export type FrameTransport = {
  post: (m: ParentMsg) => void;
  /** Hears the frame's messages until the returned function is called. */
  listen: (handle: (m: FrameMsg) => void) => () => void;
};

/** Where a draft is kept. `load` may answer later (a `vc mcp` card asks its server). */
export type DraftStore = {
  load: () => ScreenDraft | null | Promise<ScreenDraft | null>;
  save: (draft: ScreenDraft) => void;
};

/** A new version of a screen starts from what the user sent on the earlier one `from`. */
export type Carry = { from: string; state: ScreenState };

export type FrameSnapshot = {
  summary: string;
  commentMode: boolean;
  drawMode: boolean;
  editMode: boolean;
  drawTool: DrawTool;
  tokens: TokenInfo[];
  /** The screen marks text `data-editable`. */
  editable: boolean;
  /** Accept recommended is offered. */
  acceptable: boolean;
  /** The earlier version whose picks were put back, for the header. */
  carriedFrom: string | null;
  /** The screen's first h1 or h2 text; null until it reports one. */
  title: string | null;
  /** The footer's note, kept with the draft. */
  note: string;
  /** The picks as the frame last reported them. */
  state: ScreenState;
};

export type FrameSessionOptions = {
  transport: FrameTransport;
  /** The draft store now in force; undefined while nothing should be kept (a preview, a sent screen). */
  drafts?: () => DraftStore | undefined;
  carry?: () => Carry | undefined;
  /** How long a `collect` waits for the frame before it answers with what it last reported. */
  timeoutMs?: number;
};

/** The one wait for a frame's answer, `vc mcp` cards included. */
const COLLECT_TIMEOUT_MS = 1500;

export const EMPTY_STATE: ScreenState = { choices: [], fields: {}, ranks: {}, sliders: {}, comments: [] };

const INITIAL: FrameSnapshot = {
  summary: "Nothing picked yet",
  commentMode: false,
  drawMode: false,
  editMode: false,
  drawTool: "box",
  tokens: [],
  editable: false,
  acceptable: false,
  carriedFrom: null,
  title: null,
  note: "",
  state: EMPTY_STATE,
};

/** What the user has put on a screen, to tell a touched one from a fresh one (ranks and sliders start set). */
function inputSig(s: ScreenState): string {
  return JSON.stringify([s.choices, s.fields, s.ranks, s.sliders, s.comments?.length ?? 0, s.drawings?.length ?? 0, s.edits?.length ?? 0, s.tokens ?? null, s.mix ?? null, s.scores ?? null]);
}

const MODE_KEY = { comment: "commentMode", draw: "drawMode", edit: "editMode" } as const satisfies Record<FrameMode, keyof FrameSnapshot>;

const isPromise = <T>(v: T | Promise<T>): v is Promise<T> => typeof (v as { then?: unknown } | null)?.then === "function";

export class FrameSession {
  private snap: FrameSnapshot = INITIAL;
  private listeners = new Set<() => void>();
  private stop: (() => void) | null = null;
  /** The input as the screen came up (or as Claude carried it over): dirty means it changed since. */
  private baseline: string | null = null;
  /** The next state report answers a carry-over restore: it is the baseline, not the user's work. */
  private echo = false;
  /** No state from this frame yet: its first report is where a saved draft goes back in. */
  private fresh = true;
  /** The saved draft was asked for and has not come yet. */
  private loading = false;
  private waiters: ((s: Collected) => void)[] = [];
  private epoch = 0;

  constructor(private opts: FrameSessionOptions) {}

  /** Starts hearing the frame; `other` gets the messages the session does not own (events, keys, selections). */
  start(other?: (m: FrameMsg) => void): void {
    this.stop?.();
    this.stop = this.opts.transport.listen((m) => {
      if (!this.handle(m)) other?.(m);
    });
  }

  end(): void {
    this.stop?.();
    this.stop = null;
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  snapshot = (): FrameSnapshot => this.snap;

  private set(patch: Partial<FrameSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  /** A different screen (or a clean reload of it): back to the start. */
  reset(): void {
    this.fresh = true;
    this.loading = false;
    this.epoch++;
    this.baseline = null;
    this.echo = false;
    this.snap = INITIAL;
    for (const l of this.listeners) l();
  }

  /** The frame reloads in place (update_screen): its first report puts the saved draft back, as after a page reload. */
  reload(): void {
    this.fresh = true;
    // A draft still on its way belongs to the load before this one.
    this.loading = false;
    this.epoch++;
  }

  /** The user typed in the footer's note; it is kept with the draft. */
  setNote(note: string): void {
    this.set({ note });
    this.saveDraft();
  }

  private saveDraft(): void {
    const store = this.opts.drafts?.();
    if (store && !this.fresh) store.save({ state: this.snap.state, note: this.snap.note });
  }

  /** The user has picked, typed or commented here and not sent it. */
  dirty(): boolean {
    return Boolean(this.snap.note.trim()) || (this.baseline !== null && inputSig(this.snap.state) !== this.baseline);
  }

  post(m: ParentMsg): void {
    this.opts.transport.post(m);
  }

  /** Handles a message of the frame; false when it is not the session's (the caller handles it). */
  handle(m: FrameMsg): boolean {
    switch (m.type) {
      case "state":
      case "collected":
        this.report(m);
        return true;
      case "comment-mode":
        this.set({ commentMode: m.on === true });
        return true;
      case "draw-mode":
        this.set({ drawMode: m.on === true, ...((DRAW_TOOLS as readonly unknown[]).includes(m.tool) ? { drawTool: m.tool! } : {}) });
        return true;
      case "edit-mode":
        this.set({
          editMode: m.on === true,
          ...(typeof m.available === "boolean" ? { editable: m.available } : {}),
          ...(m.on ? { commentMode: false, drawMode: false } : {}),
        });
        return true;
      case "tokens":
        if (Array.isArray(m.tokens)) this.set({ tokens: m.tokens.filter((t) => t && typeof t.name === "string" && typeof t.value === "string" && typeof t.initial === "string").slice(0, 50) });
        return true;
      case "accept":
        this.set({ acceptable: m.available === true });
        return true;
      case "title":
        this.set({ title: typeof m.title === "string" && m.title.trim() ? m.title.trim().slice(0, 120) : null });
        return true;
      default:
        return false;
    }
  }

  private report(m: Extract<FrameMsg, { type: "state" | "collected" }>): void {
    this.set({ summary: m.summary, state: m.state });
    if (m.type === "state" && (this.baseline === null || this.echo)) {
      this.baseline = inputSig(m.state);
      this.echo = false;
    }
    const store = this.opts.drafts?.();
    if (store && m.type === "state") {
      if (this.fresh && this.loading) return;
      if (this.fresh) {
        const saved = store.load();
        if (isPromise(saved)) {
          this.loading = true;
          const epoch = this.epoch;
          void saved.then(
            (d) => this.firstReport(epoch, d),
            () => this.firstReport(epoch, null),
          );
        } else this.firstReport(this.epoch, saved);
      } else this.saveDraft();
    }
    if (m.type === "collected") for (const w of this.waiters.splice(0)) w(typeof m.combined === "string" ? { ...m.state, combined: m.combined } : m.state);
  }

  /** The first report of a frame: a saved draft goes back in; failing that, a carried-over one; failing that, the picks are saved. */
  private firstReport(epoch: number, saved: ScreenDraft | null): void {
    if (epoch !== this.epoch) return;
    this.loading = false;
    const store = this.opts.drafts?.();
    const carry = this.opts.carry?.();
    this.fresh = false;
    if (!store) return;
    if (saved) {
      // The frame answers with a state report of its own, which is saved then.
      this.post({ vc: "parent", type: "restore", state: saved.state, ...(carry?.from ? { from: carry.from } : {}) });
      this.set({ state: saved.state, ...(saved.note ? { note: saved.note } : {}), ...(carry?.from && saved.state.comments.some((c) => c.carried) ? { carriedFrom: carry.from } : {}) });
    } else if (carry) {
      // A new version of a screen: it starts from what the user sent on the earlier one.
      const state: ScreenState = { ...carry.state };
      this.echo = true;
      this.post({ vc: "parent", type: "restore", state, from: carry.from, carried: true });
      this.set({ state, carriedFrom: carry.from });
    } else store.save({ state: this.snap.state, note: this.snap.note });
  }

  /** Turns a mode on or off, as the user does: turning one on turns the others off, and the frame hears of it. */
  setMode(mode: FrameMode, on: boolean): void {
    const off: Partial<FrameSnapshot> = {};
    if (on) for (const m of exclusiveModes(mode)) off[MODE_KEY[m]] = false;
    this.set({ ...off, [MODE_KEY[mode]]: on });
    if (mode === "comment") this.post({ vc: "parent", type: "comment-mode", on });
    else if (mode === "draw") this.post({ vc: "parent", type: "draw-mode", on, tool: this.snap.drawTool });
    else this.post({ vc: "parent", type: "edit-mode", on });
  }

  toggleMode(mode: FrameMode): void {
    this.setMode(mode, !this.snap[MODE_KEY[mode]]);
  }

  /** Picks a Draw tool; Draw mode is on with it. */
  pickTool(tool: DrawTool): void {
    this.set({ drawTool: tool });
    this.post({ vc: "parent", type: "draw-mode", on: true, tool });
  }

  /** Asks the frame for its state and waits for the answer; `onTimeout` stands in when it stays silent. */
  private ask<T>(message: ParentMsg, pick: (s: Collected) => T, onTimeout: () => T): Promise<T> {
    return new Promise<T>((resolve) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        resolve(onTimeout());
      }, this.opts.timeoutMs ?? COLLECT_TIMEOUT_MS);
      const done = (s: Collected) => {
        clearTimeout(timer);
        resolve(pick(s));
      };
      this.waiters.push(done);
      this.post(message);
    });
  }

  /** The frame's picks now; what it last reported if it stays silent. */
  collect(): Promise<Collected> {
    return this.ask({ vc: "parent", type: "collect" }, (s) => s, () => this.snap.state);
  }

  /** Accept recommended: the frame answers with the recommendation, marked `acceptedDefault`; null when it is not offered. */
  accept(): Promise<Collected | null> {
    if (!this.snap.acceptable) return Promise.resolve(null);
    return this.ask<Collected | null>({ vc: "parent", type: "accept-recommended" }, (s) => (s.acceptedDefault ? s : null), () => null);
  }
}
