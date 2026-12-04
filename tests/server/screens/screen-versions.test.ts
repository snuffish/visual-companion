import { describe, expect, it } from "vitest";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { checkScreenResult } from "../../../src/server/session/caps.js";
import { earlierVersion, versionOf } from "../../../src/shared/screen-versions.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { FakeClock, tempDir } from "../helpers.js";

const tab = (): Client => ({ send: () => {} });

describe("server/screen-versions.ts", () => {
  it("finds the earlier version by replaces, then by -vN name", () => {
    expect(versionOf("layout-v12.html")).toEqual({ stem: "layout", version: 12 });
    const before = ["layout.html", "colors.html", "layout-v2.html"];
    expect(earlierVersion(before, "layout-v3.html")).toBe("layout-v2.html");
    expect(earlierVersion(before, "layout-v2.html")).toBe("layout.html");
    expect(earlierVersion(before, "palette.html", "colors.html")).toBe("colors.html");
    expect(earlierVersion(before, "palette.html", "missing.html")).toBeNull();
    expect(earlierVersion(before, "palette.html")).toBeNull();
    expect(earlierVersion(before, "layout.html")).toBeNull();
  });
});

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
