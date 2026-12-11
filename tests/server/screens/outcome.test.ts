import { describe, expect, it } from "vitest";
import { ScreenBroker } from "../../../src/server/screens/show-screen.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import type { ScreenCardOutcome, ScreenStatus } from "../../../src/shared/protocol.js";
import { tempDir } from "../helpers.js";

function setup() {
  const files = new SessionFiles(tempDir(), "app");
  const closed: [string, ScreenStatus, ScreenCardOutcome][] = [];
  const broker = new ScreenBroker(files, { onScreen: () => {}, onClosed: (id, s, o) => void closed.push([id, s, o]) }, (id) => `/cap/c/${id}`);
  return { broker, closed };
}

describe("ScreenBroker: the outcome a closed screen carries (screen nav)", () => {
  it("send: the choices capped at 3 values of 12 characters, and the comment count; no comment text", () => {
    const { broker, closed } = setup();
    void broker.show("a.html", "a");
    const id = broker.openScreens()[0]!.id;
    const choices = ["B", "a-very-long-choice-value", "c", "d"];
    const comments = [
      { selector: "h1", note: "too big" },
      { selector: "p", note: "secret words" },
    ];
    expect(broker.submit(id, { choices, comments })).toEqual({ ok: true });
    const outcome = { status: "sent", choices: ["B", "a-very-long-", "c"], commentCount: 2 };
    expect(closed).toEqual([[id, "sent", outcome]]);
    expect(JSON.stringify(closed)).not.toContain("secret");
    // history() (what hello replays) holds the outcome after the close.
    expect(broker.history()[0]!.outcome).toEqual(outcome);
  });

  it("cancel and supersede: the status only", async () => {
    const { broker, closed } = setup();
    void broker.show("a.html", "a");
    void broker.show("a-v2.html", "a");
    broker.cancel("tab-lost");
    expect(closed.map(([, , o]) => o)).toEqual([
      { status: "superseded", choices: [], commentCount: 0 },
      { status: "cancelled", choices: [], commentCount: 0 },
    ]);
    expect(broker.history().map((c) => c.outcome?.status)).toEqual(["superseded", "cancelled"]);
  });

  it("a waiting screen has no outcome yet", () => {
    const { broker } = setup();
    void broker.show("a.html", "a");
    expect(broker.history()[0]!.outcome).toBeUndefined();
  });
});
