import { describe, expect, it } from "vitest";
import type { ScreenCard, ScreenCardOutcome, ServerMsg } from "../../../src/shared/protocol";
import { previousVersion } from "../../../src/web/panes/ComparePane";
import { openTarget, stateOf, topicOf, topicsOf, topicState } from "../../../src/web/state/screen-topics";
import { initialState, reduce, type State } from "../../../src/web/state/state";

const card = (id: string, file: string, extra: Partial<ScreenCard> = {}): ScreenCard => ({ id, file, index: 1, total: 1, url: `/cap/c/${id}`, ...extra });
const names = (screens: ScreenCard[]) => topicsOf(screens).map((t) => [t.number, t.name, t.versions.map((v) => v.id)]);

describe("topicsOf: screens grouped into topics", () => {
  it("a -vN chain is one topic, in first-shown order, versions oldest first", () => {
    const s = [card("1", "header.html"), card("2", "nav.html"), card("3", "header-v2.html"), card("4", "header-v3.html"), card("5", "nav-v2.html")];
    expect(names(s)).toEqual([
      [1, "header", ["1", "3", "4"]],
      [2, "nav", ["2", "5"]],
    ]);
  });

  it("replaces across stems joins the replaced screen's topic", () => {
    const s = [card("1", "layout.html"), card("2", "grid.html", { replaces: "layout.html" })];
    expect(names(s)).toEqual([[1, "layout", ["1", "2"]]]);
  });

  it("v3 that replaces v1 stays in the one topic", () => {
    const s = [card("1", "a.html"), card("2", "a-v2.html"), card("3", "a-v3.html", { replaces: "a.html" })];
    expect(names(s)).toEqual([[1, "a", ["1", "2", "3"]]]);
  });

  it("the same file shown twice is the same topic", () => {
    const s = [card("1", "a.html"), card("2", "b.html"), card("3", "a.html")];
    expect(names(s)).toEqual([
      [1, "a", ["1", "3"]],
      [2, "b", ["2"]],
    ]);
  });

  it("restored cards (no replaces) still group by their -vN name", () => {
    const s = [card("1", "x.html"), card("2", "x-v2.html"), card("3", "y.html")];
    expect(names(s)).toEqual([
      [1, "x", ["1", "2"]],
      [2, "y", ["3"]],
    ]);
  });

  it("agrees with Compare's previousVersion wherever that does not fall back to the screen before", () => {
    const s = [
      card("1", "a.html"),
      card("2", "b.html"),
      card("3", "a-v2.html"),
      card("4", "c.html", { replaces: "b.html" }),
      card("5", "a-v3.html", { replaces: "a.html" }),
      card("6", "a.html"),
    ];
    const topics = topicsOf(s);
    for (const c of s) {
      const found = topicOf(topics, c.id)!;
      if (found.version === 1) continue;
      const prev = previousVersion(s, c)!;
      // previousVersion names the replaced file's latest card; the topic holds it before this one.
      expect(topicOf(topics, prev.id)?.topic).toBe(found.topic);
    }
  });
});

describe("open target and marks", () => {
  const sent: ScreenCardOutcome = { status: "sent", choices: ["B"], commentCount: 0 };
  const s = [card("1", "a.html", { outcome: sent }), card("2", "a-v2.html"), card("3", "a-v3.html", { outcome: { status: "superseded", choices: [], commentCount: 0 } })];
  const [topic] = topicsOf(s);

  it("a step opens the newest waiting version, else the latest", () => {
    expect(openTarget(topic!, [s[1]!]).id).toBe("2");
    expect(openTarget(topic!, []).id).toBe("3");
  });

  it("waiting in the inbox, sent with an outcome, else none", () => {
    expect(stateOf(s[0]!, [])).toBe("sent");
    expect(stateOf(s[1]!, [s[1]!])).toBe("waiting");
    expect(stateOf(s[2]!, [])).toBe("none");
    expect(topicState(topic!, [s[1]!])).toBe("waiting");
    expect(topicState(topic!, [])).toBe("none");
  });
});

describe("reducer: screen-closed patches the outcome", () => {
  const hello = (screens: ScreenCard[], openScreens: ScreenCard[]) =>
    ({ type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t1", messages: [], cards: [], openScreens, screens, busy: false, handover: null, stopped: false }) as unknown as ServerMsg;
  const o = (status: ScreenCardOutcome["status"]): ScreenCardOutcome => ({ status, choices: status === "sent" ? ["A"] : [], commentCount: 0 });
  const a = card("a", "a.html", { openedAt: 1 });
  const b = card("b", "b.html", { openedAt: 2 });
  const start = (): State => reduce(initialState, hello([a, b], [a, b]));

  it("on the open screen, and the sent screen kept dimmed carries it", () => {
    let s = reduce(start(), { type: "screen-closed", id: "b", status: "cancelled", outcome: o("cancelled") });
    s = reduce(s, { type: "screen-closed", id: "a", status: "sent", outcome: o("sent") });
    expect(s.screens.map((x) => x.outcome?.status)).toEqual(["sent", "cancelled"]);
    expect(s.sentScreen?.outcome).toEqual(o("sent"));
  });

  it("on a screen not in view (the early return)", () => {
    const s = reduce(start(), { type: "screen-closed", id: "b", status: "sent", outcome: o("sent") });
    expect(s.screen?.id).toBe("a");
    expect(s.screens.find((x) => x.id === "b")?.outcome).toEqual(o("sent"));
  });

  it("on a superseded screen", () => {
    const s = reduce(start(), { type: "screen-closed", id: "a", status: "superseded", outcome: o("superseded") });
    expect(s.screens.find((x) => x.id === "a")?.outcome?.status).toBe("superseded");
  });

  it("an unknown id changes no screen", () => {
    const before = start();
    const s = reduce(before, { type: "screen-closed", id: "zz", status: "sent", outcome: o("sent") });
    expect(s.screens).toEqual(before.screens);
  });

  it("a hello replay keeps the outcome the server holds", () => {
    const s = reduce(initialState, hello([{ ...a, outcome: o("sent") }, b], [b]));
    expect(s.screens[0]!.outcome).toEqual(o("sent"));
  });
});
