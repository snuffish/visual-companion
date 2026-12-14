import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { changedSinceBase } from "../../../src/server/decisions/check.js";
import { changedSince, headSha, isRefArg } from "../../../src/server/util/git.js";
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

  it("never hands git a base it would read as an option", async () => {
    const repo = tempDir();
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "ignore" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "x");
    expect(isRefArg("origin/main")).toBe(true);
    expect(isRefArg("HEAD~1")).toBe(true);
    for (const bad of ["", "-p", `--output=${join(repo, "pwned")}`, "a\nb"]) expect(isRefArg(bad)).toBe(false);
    expect(await changedSince(repo, `--output=${join(repo, "pwned")}`)).toBeNull();
    expect(existsSync(join(repo, "pwned"))).toBe(false);
    await expect(changedSinceBase(repo, `--output=${join(repo, "pwned")}`)).rejects.toThrow(/not a branch/);
    expect(existsSync(join(repo, "pwned"))).toBe(false);
  });
});
