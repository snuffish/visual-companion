import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SessionFiles } from "../../server/session-files.js";
import { tempDir } from "./helpers.js";

describe("server/session-files.ts", () => {
  it("result.json is replaced whole and leaves no temp file behind", () => {
    const files = new SessionFiles(tempDir(), "s1");
    files.writeResult({ screen: "a.html", choices: ["x"] });
    files.writeResult({ screen: "b.html", choices: ["y"] });
    expect(JSON.parse(readFileSync(files.resultPath, "utf8"))).toEqual({ screen: "b.html", choices: ["y"] });
    expect(statSync(files.resultPath).mode & 0o777).toBe(0o600);
    expect(readdirSync(files.dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("events rolls over to events.1 once it passes the size cap", () => {
    const files = new SessionFiles(tempDir(), "s1", 200);
    const events = files.dir + "/events";
    for (let i = 0; i < 4; i++) files.appendEvent({ i, pad: "x".repeat(60) });
    expect(existsSync(events + ".1")).toBe(true);
    const all = [events + ".1", events].flatMap((p) => readFileSync(p, "utf8").trim().split("\n").map((l) => JSON.parse(l).i));
    expect(all).toEqual([0, 1, 2, 3]);
    expect(statSync(events).size).toBeLessThan(200);
  });
});
