import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lockFork } from "../../../src/server/cli/lock.js";
import { tempDir } from "../helpers.js";

const ID = "3f21c524-468e-4cbf-aa17-2f754f1e0709";

describe("server/lock.ts", () => {
  it("refuses a second fork of the same id while the owner lives; takes over a stale lock", () => {
    const root = tempDir();
    const release = lockFork(root, ID);
    expect(() => lockFork(root, ID)).toThrow(/already open/);
    release();
    const again = lockFork(root, ID);
    again();
    lockFork(root, ID, 2 ** 22 + 12345)();
    writeFileSync(join(root, ".visual-companion", "locks", `${ID}.pid`), String(2 ** 22 + 12345));
    expect(() => lockFork(root, ID)()).not.toThrow();
  });
});
