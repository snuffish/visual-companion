import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listRunning, runningDir, writeRunFile, type RunInfo } from "../../../src/server/cli/running.js";
import { tempDir } from "../helpers.js";

const info = (pid: number, at: number, repo: string | null = "/r/.git"): RunInfo => ({ pid, port: 4000 + pid, token: `t${pid}`, cwd: "/r", repo, at });
const all = () => true;

describe("server/cli/running.ts", () => {
  it("writes the run file 0600 in a 0700 folder and removes it on release", () => {
    const root = tempDir();
    const f = writeRunFile(root, info(1, 5));
    const path = join(runningDir(root), "1.json");
    if (process.platform !== "win32") {
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(statSync(runningDir(root)).mode & 0o777).toBe(0o700);
    }
    expect(listRunning(root, "/r/.git", all)).toEqual([info(1, 5)]);
    f.release();
    expect(existsSync(path)).toBe(false);
    f.move(root, "/r", "/r/.git"); // after release: nothing comes back
    expect(existsSync(path)).toBe(false);
  });

  it("lists this repo's live runs oldest first, drops dead and foreign files, skips same-name repos", () => {
    const root = tempDir();
    writeRunFile(root, info(3, 30));
    writeRunFile(root, info(2, 20));
    writeRunFile(root, info(4, 10, "/other/.git"));
    writeRunFile(root, info(9, 1)); // dead
    writeFileSync(join(runningDir(root), "7.json"), "not json");
    const alive = (pid: number) => pid !== 9;
    expect(listRunning(root, "/r/.git", alive).map((r) => r.pid)).toEqual([2, 3]);
    expect(listRunning(root, "/other/.git", alive).map((r) => r.pid)).toEqual([4]);
    expect(readdirSync(runningDir(root)).sort()).toEqual(["2.json", "3.json", "4.json"]);
    expect(listRunning(tempDir(), null, alive)).toEqual([]);
  });

  it("moves to another repo's artifact root when the session switches there", () => {
    const a = tempDir();
    const b = tempDir();
    const f = writeRunFile(a, info(1, 5));
    f.move(b, "/s", "/s/.git");
    expect(listRunning(a, "/r/.git", all)).toEqual([]);
    expect(listRunning(b, "/s/.git", all)).toMatchObject([{ pid: 1, cwd: "/s", token: "t1" }]);
    f.release();
    expect(readdirSync(runningDir(b))).toEqual([]);
  });
});
