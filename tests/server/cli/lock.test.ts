import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lockFork } from "../../../src/server/cli/lock.js";
import { processStart } from "../../../src/server/util/process.js";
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

  it("records the owner's start time and takes over a lock whose pid was reused by another process", () => {
    const root = tempDir();
    const file = join(root, ".visual-companion", "locks", `${ID}.pid`);
    const release = lockFork(root, ID);
    expect(readFileSync(file, "utf8")).toBe(`${process.pid} ${processStart(process.pid)}`);
    release();
    // This process's pid, but a start time it never had: a crashed vc whose pid came back to someone else.
    writeFileSync(file, `${process.pid} not-this-process`);
    const mine = lockFork(root, ID);
    expect(readFileSync(file, "utf8")).toBe(`${process.pid} ${processStart(process.pid)}`);
    expect(() => lockFork(root, ID)).toThrow(/already open/);
    mine();
    // An older lock with a live pid and no start time is still honoured.
    writeFileSync(file, String(process.pid));
    expect(() => lockFork(root, ID)).toThrow(/already open/);
    expect(readdirSync(join(root, ".visual-companion", "locks"))).toEqual([`${ID}.pid`]);
  });
});
