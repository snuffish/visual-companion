// The version-chain rules (which earlier screen a new one continues, the next-version names, how names
// read) are owned by screen-versions.oracle.test.ts. These examples cover what the Hub carries over: the
// sent picks without the message, a mixed-in part, a screen never sent carries nothing, and `carried`
// on comments.
import { describe, expect, it } from "vitest";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { checkScreenResult } from "../../../src/server/session/caps.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { FakeClock, tempDir } from "../helpers.js";

const tab = (): Client => ({ send: () => {} });

describe("show_screen carries the earlier version's answer", () => {
  function setup() {
    const hub = new Hub({ files: new SessionFiles(tempDir(), "s1"), context: { cwd: "/w", forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, clock: new FakeClock() });
    hub.connect(tab());
    return hub;
  }
  const sent = { choices: ["b"], fields: { title: "X" }, ranks: { w: ["2", "1"] }, sliders: { gap: 12 }, comments: [{ selector: "#hdr", note: "taller" }], message: "go", labels: { b: "B" } };

  it("a -vN screen gets replaces and the earlier screen's sent picks, without the message", async () => {
    const hub = setup();
    const v1 = hub.screens.show("layout.html", "<p>1</p>");
    hub.handle(tab(), { type: "screen-submit", id: hub.screens.current()!.id, result: sent });
    await v1;
    void hub.screens.show("layout-v2.html", "<p>2</p>");
    const card = hub.screens.current()!;
    expect(card.replaces).toBe("layout.html");
    expect(card.carry).toEqual({ from: "layout.html", state: { choices: ["b"], fields: { title: "X" }, ranks: { w: ["2", "1"] }, sliders: { gap: 12 }, comments: [{ selector: "#hdr", note: "taller" }] } });
  });

  it("a mixed-in part carries over too", async () => {
    const hub = setup();
    const v1 = hub.screens.show("hdr.html", "<p>1</p>");
    hub.handle(tab(), { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: ["b"], mix: { header: "c" } } });
    await v1;
    void hub.screens.show("hdr-v2.html", "<p>2</p>");
    expect(hub.screens.current()!.carry?.state.mix).toEqual({ header: "c" });
  });

  it("replaces names any earlier screen; one never sent carries nothing", async () => {
    const hub = setup();
    void hub.screens.show("colors.html", "<p>c</p>");
    void hub.screens.show("palette.html", "<p>p</p>", "colors.html");
    const card = hub.screens.current()!;
    expect(card.replaces).toBe("colors.html");
    expect(card.carry).toBeUndefined();
    void hub.screens.show("fresh.html", "<p>f</p>");
    expect(hub.screens.current()!.replaces).toBeUndefined();
  });

  it("results accept carried: true on a comment and drop carried: false", () => {
    const r = checkScreenResult({ comments: [{ selector: "#a", note: "x", carried: true }, { selector: "#b", note: "y", carried: false }] });
    expect(r.ok && r.value.comments).toEqual([{ selector: "#a", note: "x", carried: true }, { selector: "#b", note: "y" }]);
    expect(checkScreenResult({ comments: [{ selector: "#a", note: "x", carried: "yes" }] }).ok).toBe(false);
  });
});
