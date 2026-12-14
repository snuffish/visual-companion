import { describe, expect, it, vi } from "vitest";
import { exclusiveModes, type FrameMsg, type ParentMsg, type ScreenState } from "../../src/shared/frame-protocol";
import { FrameSession, type Carry, type DraftStore, type ScreenDraft } from "../../src/shared/frame-session";

const state = (over: Partial<ScreenState> = {}): ScreenState => ({ choices: [], fields: {}, ranks: {}, sliders: {}, comments: [], ...over });

/** A transport that records what the session posts and lets a test speak as the frame. */
function rig(opts: { store?: DraftStore | null; carry?: Carry; timeoutMs?: number } = {}) {
  const posted: ParentMsg[] = [];
  let handler: ((m: FrameMsg) => void) | null = null;
  const other: FrameMsg[] = [];
  const store = opts.store === null ? undefined : opts.store;
  const session = new FrameSession({
    transport: { post: (m) => void posted.push(m), listen: (h) => ((handler = h), () => (handler = null)) },
    drafts: () => store,
    carry: () => opts.carry,
    ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
  });
  session.start((m) => void other.push(m));
  const frame = (m: FrameMsg) => handler?.(m);
  const report = (s: ScreenState, summary = "s") => frame({ vc: "screen", type: "state", state: s, summary });
  return { session, posted, frame, report, other, listening: () => handler !== null };
}

const memory = (initial: ScreenDraft | null = null) => {
  const saves: ScreenDraft[] = [];
  const store: DraftStore = { load: () => initial, save: (d) => void saves.push(d) };
  return { store, saves };
};

describe("shared/frame-session.ts", () => {
  it("the first report with a saved draft puts it back; the picks are saved on the report that answers", () => {
    const saved: ScreenDraft = { state: state({ choices: ["a"] }), note: "kept" };
    const { store, saves } = memory(saved);
    const { session, posted, report } = rig({ store });
    report(state());
    expect(posted).toEqual([{ vc: "parent", type: "restore", state: saved.state }]);
    expect(session.snapshot().note).toBe("kept");
    expect(session.snapshot().state).toEqual(saved.state);
    expect(saves).toEqual([]);
    report(saved.state);
    expect(saves).toEqual([{ state: saved.state, note: "kept" }]);
  });

  it("with no draft and a carry, the new version starts from the earlier answer, and the echo is the baseline", () => {
    const { store, saves } = memory();
    const carry: Carry = { from: "v1.html", state: state({ choices: ["b"], comments: [{ selector: "#x", note: "n", carried: true }] }) };
    const { session, posted, report } = rig({ store, carry });
    report(state());
    expect(posted).toEqual([{ vc: "parent", type: "restore", state: carry.state, from: "v1.html", carried: true }]);
    expect(session.snapshot().carriedFrom).toBe("v1.html");
    // The frame's answer to the restore is where "dirty" starts counting.
    report(carry.state);
    expect(session.dirty()).toBe(false);
    report(state({ choices: ["b", "c"], comments: carry.state.comments }));
    expect(session.dirty()).toBe(true);
    expect(saves).toHaveLength(2);
  });

  it("with neither, the first report is saved as it is; every later one too", () => {
    const { store, saves } = memory();
    const { report } = rig({ store });
    report(state({ choices: ["a"] }));
    report(state({ choices: ["b"] }));
    expect(saves.map((s) => s.state.choices)).toEqual([["a"], ["b"]]);
  });

  it("keeps nothing without a store (a preview, a sent screen) and never restores", () => {
    const { session, posted, report } = rig({ store: null, carry: { from: "v1.html", state: state({ choices: ["x"] }) } });
    report(state({ choices: ["a"] }));
    expect(posted).toEqual([]);
    expect(session.snapshot().state.choices).toEqual(["a"]);
  });

  it("a draft that arrives later is applied once; reports meanwhile save nothing", async () => {
    const saves: ScreenDraft[] = [];
    let arrive!: (d: ScreenDraft | null) => void;
    const store: DraftStore = { load: () => new Promise((r) => (arrive = r)), save: (d) => void saves.push(d) };
    const { session, posted, report } = rig({ store });
    report(state({ choices: ["a"] }));
    report(state({ choices: ["a", "b"] }));
    expect(posted).toEqual([]);
    expect(saves).toEqual([]);
    arrive({ state: state({ choices: ["z"] }), note: "n" });
    await Promise.resolve();
    expect(posted).toEqual([{ vc: "parent", type: "restore", state: state({ choices: ["z"] }) }]);
    expect(session.snapshot().note).toBe("n");
    // A draft that fails to load starts from the report instead.
    const failing = rig({ store: { load: () => Promise.reject(new Error("no")), save: (d) => void saves.push(d) } });
    failing.report(state({ choices: ["q"] }));
    await Promise.resolve();
    await Promise.resolve();
    expect(saves.at(-1)!.state.choices).toEqual(["q"]);
  });

  it("a draft that arrives after the screen changed is dropped", async () => {
    let arrive!: (d: ScreenDraft | null) => void;
    const store: DraftStore = { load: () => new Promise((r) => (arrive = r)), save: () => {} };
    const { session, posted, report } = rig({ store });
    report(state());
    session.reset();
    arrive({ state: state({ choices: ["old"] }), note: "" });
    await Promise.resolve();
    expect(posted).toEqual([]);
  });

  it("a note is saved with the picks once the first report is in; reload takes the saved draft again", () => {
    const saves: ScreenDraft[] = [];
    let kept: ScreenDraft | null = null;
    const store: DraftStore = { load: () => kept, save: (d) => void saves.push((kept = d)) };
    const { session, report, posted } = rig({ store });
    session.setNote("early");
    expect(saves).toEqual([]);
    report(state({ choices: ["a"] }));
    session.setNote("later");
    expect(saves.at(-1)).toMatchObject({ note: "later" });
    session.reload();
    report(state());
    // The saved draft goes back to the new frame, not the empty state it first reported.
    expect(posted).toEqual([{ vc: "parent", type: "restore", state: state({ choices: ["a"] }) }]);
    expect(session.snapshot().note).toBe("later");
  });

  it("a reload while a draft is still loading drops that draft", async () => {
    let arrive!: (d: ScreenDraft | null) => void;
    const store: DraftStore = { load: () => new Promise((r) => (arrive = r)), save: () => {} };
    const { session, posted, report } = rig({ store });
    report(state());
    session.reload();
    arrive({ state: state({ choices: ["old"] }), note: "" });
    await Promise.resolve();
    expect(posted).toEqual([]);
  });

  it("collect asks the frame and takes its answer, with the combined markup", async () => {
    const { session, posted, frame } = rig();
    const p = session.collect();
    expect(posted).toEqual([{ vc: "parent", type: "collect" }]);
    frame({ vc: "screen", type: "collected", state: state({ choices: ["a"], mixSeen: true }), summary: "s", combined: "<p>c</p>" });
    expect(await p).toMatchObject({ choices: ["a"], combined: "<p>c</p>" });
  });

  it("collect falls back to the last report after the one timeout; accept answers null", async () => {
    vi.useFakeTimers();
    try {
      const { session, report, frame } = rig({ timeoutMs: 1500 });
      report(state({ choices: ["last"] }));
      const p = session.collect();
      await vi.advanceTimersByTimeAsync(1500);
      expect((await p).choices).toEqual(["last"]);
      expect(await session.accept()).toBeNull();
      frame({ vc: "screen", type: "accept", available: true });
      const a = session.accept();
      await vi.advanceTimersByTimeAsync(1500);
      expect(await a).toBeNull();
      const b = session.accept();
      frame({ vc: "screen", type: "collected", state: state({ acceptedDefault: true, choices: ["r"] }), summary: "s" });
      expect(await b).toMatchObject({ acceptedDefault: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("one mode at a time: turning one on turns the others off here and tells the frame", () => {
    const { session, posted, frame } = rig();
    session.toggleMode("comment");
    expect(posted.at(-1)).toEqual({ vc: "parent", type: "comment-mode", on: true });
    frame({ vc: "screen", type: "edit-mode", on: true, available: true });
    expect(session.snapshot()).toMatchObject({ editMode: true, editable: true, commentMode: false, drawMode: false });
    session.toggleMode("draw");
    expect(posted.at(-1)).toEqual({ vc: "parent", type: "draw-mode", on: true, tool: "box" });
    expect(session.snapshot()).toMatchObject({ drawMode: true, editMode: false, commentMode: false });
    session.pickTool("pen");
    expect(posted.at(-1)).toEqual({ vc: "parent", type: "draw-mode", on: true, tool: "pen" });
    session.toggleMode("draw");
    expect(session.snapshot().drawMode).toBe(false);
    expect(exclusiveModes("draw")).toEqual(["comment", "edit"]);
  });

  it("takes the tool and mode the frame reports, ignores a tool that is not one, and hands the rest to the caller", () => {
    const { session, frame, other } = rig();
    frame({ vc: "screen", type: "draw-mode", on: true, tool: "arrow" });
    frame({ vc: "screen", type: "draw-mode", on: true, tool: "spray" as never });
    expect(session.snapshot()).toMatchObject({ drawMode: true, drawTool: "arrow" });
    frame({ vc: "screen", type: "tokens", tokens: [{ name: "--a", kind: "color", value: "#fff", initial: "#fff" }, { name: 3 } as never] });
    expect(session.snapshot().tokens).toHaveLength(1);
    frame({ vc: "screen", type: "key", key: "x", code: "KeyX", shift: false, alt: false });
    frame({ vc: "screen", type: "event", event: { type: "click" } });
    expect(other.map((m) => m.type)).toEqual(["key", "event"]);
  });

  it("reset forgets the screen's state and modes; end stops listening", () => {
    const { session, report, frame, listening } = rig();
    report(state({ choices: ["a"] }), "Picked: a");
    frame({ vc: "screen", type: "comment-mode", on: true });
    session.reset();
    expect(session.snapshot()).toMatchObject({ summary: "Nothing picked yet", commentMode: false, state: state() });
    expect(listening()).toBe(true);
    session.end();
    expect(listening()).toBe(false);
  });

  it("subscribers hear every change", () => {
    const { session, report } = rig();
    const heard = vi.fn();
    const off = session.subscribe(heard);
    report(state());
    session.toggleMode("comment");
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    session.toggleMode("comment");
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
