import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { headSha } from "../../../src/server/util/git.js";
import { tempDir } from "../helpers.js";

describe("server/git.ts", () => {
  it("reads HEAD in a git checkout and null elsewhere", async () => {
    const repo = tempDir();
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "ignore" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "x");
    const want = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    expect(await headSha(repo)).toBe(want);
    expect(await headSha(tempDir())).toBeNull();
    expect(await headSha("/no/such/folder")).toBeNull();
  });
});
