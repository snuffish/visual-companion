import { describe, expect, it } from "vitest";
import { initialState, reduce, type State } from "../../../src/web/state/state";
import type { ScreenCard, ServerMsg, SurfaceCard } from "../../../src/shared/protocol";

const hello = (extra: Record<string, unknown> = {}) =>
  ({ type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t1", messages: [], cards: [], openScreens: [], busy: false, handover: null, stopped: false, ...extra }) as unknown as ServerMsg;
const surface = (id: string, rev = 1, title = id): SurfaceCard => ({ id, title, rev });
const run = (msgs: Parameters<typeof reduce>[1][], s: State = initialState) => msgs.reduce(reduce, s);
const screen: ScreenCard = { id: "x", file: "x.html", index: 1, total: 1, url: "http://127.0.0.1:1/cap/c/x" };

describe("surfaces state (A2UI, experimental)", () => {
  it("a surface shown raises the pane; an update to it does not", () => {
    const s = run([hello(), { type: "surface", surface: surface("a"), messages: [], reset: true }]);
    expect(s.surfaces).toEqual([surface("a")]);
    expect(s.surfaceRaised).toEqual({ id: "a", n: 1 });
    const t = reduce(s, { type: "surface", surface: surface("a", 2), messages: [], reset: false });
    expect(t.surfaces).toEqual([surface("a", 2)]);
    expect(t.surfaceRaised).toBe(s.surfaceRaised);
  });

  it("'Sent to Claude' holds for the rev it was sent from; a close forgets the surface", () => {
    let s = run([hello(), { type: "surface", surface: surface("a", 3), messages: [], reset: true }, { type: "surface-sent", id: "a" }]);
    expect(s.surfaceSent).toEqual({ a: 3 });
    s = reduce(s, { type: "surface-closed", id: "a" });
    expect(s.surfaces).toEqual([]);
    expect(s.surfaceSent).toEqual({});
  });

  it("a hello brings the surfaces back up only when no screen waits", () => {
    const logs = [{ surface: surface("a"), messages: [] }, { surface: surface("b"), messages: [] }];
    expect(run([hello({ surfaces: logs })]).surfaceRaised).toEqual({ id: "b", n: 1 });
    expect(run([hello({ surfaces: logs, openScreens: [screen] })]).surfaceRaised).toBeNull();
  });
});
