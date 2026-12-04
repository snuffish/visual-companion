import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pendingMix } from "../../../src/server/decisions/mix-gate.js";
import { readResultsLog, renderDecisions } from "../../../src/server/decisions/decisions.js";
import { combinedName, ScreenBroker } from "../../../src/server/screens/show-screen.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { CAPS } from "../../../src/shared/protocol.js";
import { tempDir } from "../helpers.js";

function setup() {
  const files = new SessionFiles(tempDir(), "app1");
  const broker = new ScreenBroker(files, { onScreen: () => {}, onClosed: () => {} }, (id) => `/cap/c/${id}`);
  return { files, broker };
}

const MIXED = { choices: ["b"], mix: { header: "c" } };

describe("combined view of a mixed pick, server side", () => {
  it("names the combined file after the screen", () => {
    expect(combinedName("layout-v2.html")).toBe("layout-v2-combined.html");
  });

  it("saves the combined markup beside the screens when the result says mixSeen, and the gate stays open", async () => {
    const { files, broker } = setup();
    const answer = broker.show("layout.html", "<div>x</div>");
    expect(broker.submit(broker.current()!.id, { ...MIXED, mixSeen: true }, [], "<div>combined</div>")).toEqual({ ok: true });
    const out = await answer;
    const path = join(files.content, "layout-combined.html");
    expect(out).toMatchObject({ status: "sent", combined: path, result: { mixSeen: true, mix: { header: "c" } } });
    expect(readFileSync(path, "utf8")).toBe("<div>combined</div>");
    const lines = readResultsLog(files.dir);
    expect(lines.at(-1)).toMatchObject({ screen: "layout.html", mixSeen: true });
    expect(pendingMix(lines)).toBeNull();
    expect(renderDecisions(lines)).toContain("- **Combined:** seen in the screen before sending");
  });

  it("saves nothing without mixSeen, and the mix waits for a combined screen", async () => {
    const { files, broker } = setup();
    const answer = broker.show("layout.html", "<div>x</div>");
    broker.submit(broker.current()!.id, MIXED, [], "<div>combined</div>");
    expect(await answer).not.toHaveProperty("combined");
    expect(existsSync(join(files.content, "layout-combined.html"))).toBe(false);
    expect(pendingMix(readResultsLog(files.dir))).toEqual({ screen: "layout.html", mix: { header: "c" } });
  });

  it("rejects combined markup that is not text or too large, and keeps waiting", () => {
    const { broker } = setup();
    void broker.show("layout.html", "<div>x</div>");
    const id = broker.current()!.id;
    expect(broker.submit(id, { ...MIXED, mixSeen: true }, [], 42)).toMatchObject({ ok: false });
    expect(broker.submit(id, { ...MIXED, mixSeen: true }, [], "x".repeat(CAPS.combinedHtml + 1))).toMatchObject({ ok: false });
    expect(broker.current()?.id).toBe(id);
  });
});
