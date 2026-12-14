import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handbackMessage, renderHandback } from "../../../src/server/session/handback.js";
import type { Contract } from "../../../src/server/decisions/contract.js";
import { tempDir } from "../helpers.js";

const ORIG = "11111111-2222-3333-4444-555555555555";
const COPY = "99999999-8888-7777-6666-555555555555";

const contract = (screen: string, agreed: boolean[]): Contract =>
  ({
    screen,
    version: 1,
    state: agreed.every(Boolean) ? "agreed" : "proposed",
    reminded: false,
    file: `contract-${screen}`,
    rows: agreed.map((a) => ({ agreed: a, note: "" })),
    updatedAt: 1,
  }) as unknown as Contract;

describe("server/handback.ts", () => {
  it("names both sessions, the files, each contract's state and the last reply", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "decisions.md"), "x");
    const note = renderHandback({
      originalId: ORIG,
      copyId: COPY,
      dir,
      resultPath: join(dir, "result.json"),
      screens: ["card-layout.html", "inquiry-objects.html"],
      contracts: [contract("card-layout.html", [true, true]), contract("inquiry-objects.html", [true, false])],
      lastReply: "Both contracts are agreed.",
    });
    expect(note).toContain(`Continue in session ${ORIG}; nobody continues the copy.`);
    expect(note).toContain(`- Copy session: ${COPY}`);
    expect(note).toContain(`- Decision log: ${join(dir, "decisions.md")}`);
    expect(note).toContain("- Screens shown: card-layout.html, inquiry-objects.html");
    expect(note).toContain(`- card-layout.html: agreed, 2 rows (${join(dir, "contract-card-layout.json")})`);
    expect(note).toContain("- inquiry-objects.html: proposed, 2 rows, 1 not agreed");
    expect(note).toContain("Both contracts are agreed.");
  });

  it("leaves out what is not there and cuts a long reply", () => {
    const dir = tempDir();
    const note = renderHandback({ originalId: ORIG, copyId: COPY, dir, resultPath: join(dir, "result.json"), screens: [], contracts: [], lastReply: "y".repeat(5000) });
    expect(note).not.toContain("Decision log");
    expect(note).not.toContain("Screens shown");
    expect(note).not.toContain("## Build contracts");
    expect(note).toContain(`${"y".repeat(4000)}…`);
    expect(note).not.toContain("y".repeat(4001));
  });

  it("the message points to the note", () => {
    expect(handbackMessage("/a/handback.md")).toBe("The Visual Companion session is done. Read /a/handback.md and continue from it.");
  });
});
