import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ScreenBroker, screenConfidence } from "../../../src/server/screens/show-screen.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { renderExport } from "../../../src/server/decisions/export.js";
import { recommendationNote } from "../../../src/shared/result-fields.js";
import { tempDir } from "../helpers.js";

describe("confidence (D6)", () => {
  it("reads data-confidence from a .recommended tag or a [data-choice], lowest wins; other elements don't count", () => {
    expect(screenConfidence(`<div data-choice="a"><span class="recommended" data-confidence="high">R</span></div>`)).toBe("high");
    expect(screenConfidence(`<div data-choice="a" data-confidence='medium'><span class="recommended">R</span></div>`)).toBe("medium");
    expect(screenConfidence(`<span class="x recommended" data-confidence="high"></span><span class="recommended" data-confidence="LOW"></span>`)).toBe("low");
    expect(screenConfidence(`<p data-confidence="low">not a recommendation</p>`)).toBeUndefined();
    expect(screenConfidence(`<span class="recommended" data-confidence="sure"></span>`)).toBeUndefined();
  });

  it("puts it on the card, and follows update_screen", () => {
    const files = new SessionFiles(tempDir(), "app");
    const broker = new ScreenBroker(files, { onScreen: () => {}, onClosed: () => {} }, (id) => id);
    void broker.show("q.html", `<div data-choice="a"><span class="recommended" data-confidence="low">R</span></div>`, undefined, { wait: false });
    expect(broker.openScreens()[0]!.confidence).toBe("low");
    const r = broker.update("q.html", "<p>no recommendation now</p>");
    expect(r.ok && r.card.confidence).toBeUndefined();
  });

  it("decisions.md and the export say how sure the recommendation was", () => {
    const files = new SessionFiles(tempDir(), "app");
    const broker = new ScreenBroker(files, { onScreen: () => {}, onClosed: () => {} }, (id) => id);
    void broker.show("q.html", "x");
    const id = broker.openScreens()[0]!.id;
    expect(broker.submit(id, { choices: ["b"], recommended: ["b"], labels: { b: "Toolbar" }, confidence: "low" })).toEqual({ ok: true });
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **Recommended:** Toolbar (`b`) (confidence low; followed)");
    const line = JSON.parse(readFileSync(join(files.dir, "results.jsonl"), "utf8").trim());
    expect(line.confidence).toBe("low");
    const html = renderExport({ cwd: "/w", session: null, date: new Date(0), screens: [{ file: "q.html", html: "x", dir: files.content }], lines: [line], contracts: [], frameCss: "", contentDir: files.content, sessionDir: files.dir });
    expect(html).toContain("(confidence low; followed)");
    void broker.show("r.html", "x");
    expect(broker.submit(broker.openScreens()[0]!.id, { choices: [], confidence: "sure" })).toEqual({ ok: false, error: "confidence must be high, medium or low" });
    expect(recommendationNote(false, undefined, "**overridden**")).toBe("**overridden**");
  });
});
