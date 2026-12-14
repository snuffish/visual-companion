import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appSessionDirs, contractFile, isContractFile, readJsonl, VC_DIR } from "../../../src/server/session/session-store.js";
import { tempDir } from "../helpers.js";

describe("session store", () => {
  it("reads a jsonl file oldest first, skipping blank, torn and non-object lines", () => {
    const file = join(tempDir(), "log.jsonl");
    writeFileSync(file, '{"a":1}\n\n[1,2]\n"text"\n{"b":2}\n{"torn":');
    expect(readJsonl(file)).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("reads a missing file as empty", () => {
    expect(readJsonl(join(tempDir(), "none.jsonl"))).toEqual([]);
  });

  it("lists the app-session folders under each root once, and only folders", () => {
    const root = tempDir();
    mkdirSync(join(root, VC_DIR, "run-a"), { recursive: true });
    mkdirSync(join(root, VC_DIR, "run-b"));
    writeFileSync(join(root, VC_DIR, "last-session.json"), "{}");
    expect(appSessionDirs([root, root, join(root, "missing")]).sort()).toEqual([join(root, VC_DIR, "run-a"), join(root, VC_DIR, "run-b")]);
  });

  it("names a mockup's contract file and recognises it", () => {
    expect(contractFile("layout-v2.html")).toBe("contract-layout-v2.json");
    expect(isContractFile(contractFile("layout.html"))).toBe(true);
    expect(isContractFile("contract-layout-1.html")).toBe(false);
  });
});
