import { describe, expect, it } from "vitest";
import { AUTO_ALLOWED_TOOLS, CardBroker, SKIP_COMBINED_MOCKUP_TOOL } from "../../../src/server/agent/permissions.js";
import { readResultsLog } from "../../../src/server/decisions/decisions.js";
import { pendingMix } from "../../../src/server/decisions/mix-gate.js";
import { skipCombinedMockup } from "../../../src/server/screens/show-screen.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

describe("server/show-screen.ts skip_combined_mockup", () => {
  const setup = (allow: boolean) => {
    const files = new SessionFiles(tempDir(), "s1");
    files.writeResult({ screen: "layout.html", choices: ["b"], mix: { header: "c" } });
    const asked: [string, string][] = [];
    const confirm = async (tool: string, detail: string) => (asked.push([tool, detail]), allow);
    return { files, asked, confirm };
  };

  it("Allow writes a mix-waived line, which clears the gate", async () => {
    const { files, asked, confirm } = setup(true);
    const out = await skipCombinedMockup({ files, confirm }, { screen: "layout.html", reason: "the user  wants it built now" });
    expect(out.waived).toBe(true);
    expect(asked).toEqual([["Build without the combined mockup", "layout.html: the user wants it built now"]]);
    expect(readResultsLog(files.dir).at(-1)).toMatchObject({ type: "mix-waived", screen: "layout.html", reason: "the user wants it built now" });
    expect(pendingMix(readResultsLog(files.dir))).toBeNull();
  });

  it("Deny writes nothing and says to keep the gate", async () => {
    const { files, confirm } = setup(false);
    const before = readResultsLog(files.dir).length;
    const out = await skipCombinedMockup({ files, confirm }, { screen: "layout.html", reason: "x" });
    expect(out).toMatchObject({ waived: false, message: expect.stringContaining("combined screen") });
    expect(readResultsLog(files.dir)).toHaveLength(before);
    expect(pendingMix(readResultsLog(files.dir))).not.toBeNull();
  });

  it("the tool needs no card of its own: its handler's card is the approval", async () => {
    expect(AUTO_ALLOWED_TOOLS.has(SKIP_COMBINED_MOCKUP_TOOL)).toBe(true);
    const broker = new CardBroker({ onCard: () => {}, onClosed: () => {} });
    const r = await broker.canUseTool(SKIP_COMBINED_MOCKUP_TOOL, { screen: "a.html", reason: "r" }, { signal: new AbortController().signal, toolUseID: "t", mcpServer: { source: "sdk" } } as never);
    expect(r?.behavior).toBe("allow");
    expect(broker.cards()).toEqual([]);
  });
});
