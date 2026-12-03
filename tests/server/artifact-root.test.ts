import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { artifactRoot } from "../../server/main.js";
import { tempDir } from "./helpers.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });

describe("server/main.ts artifactRoot", () => {
  const base = tempDir();
  const env = { AGENT_ARTIFACTS_DIR: join(base, "artifacts") } as NodeJS.ProcessEnv;
  const repo = join(base, "my-repo");
  mkdirSync(repo);
  git(repo, "init", "-q");
  git(repo, "commit", "-q", "--allow-empty", "-m", "init");
  const worktree = join(base, "elsewhere", "a-worktree");
  mkdirSync(join(base, "elsewhere"));
  git(repo, "worktree", "add", "-q", "--detach", worktree);

  it("names the folder after the repo in the main checkout", () => {
    expect(artifactRoot(repo, env)).toBe(join(base, "artifacts", "my-repo"));
  });
  it("names the folder after the main repo from a linked worktree", () => {
    expect(artifactRoot(worktree, env)).toBe(join(base, "artifacts", "my-repo"));
  });
  it("falls back to the folder name outside git", () => {
    const plain = join(base, "plain-dir");
    mkdirSync(plain);
    expect(artifactRoot(plain, env)).toBe(join(base, "artifacts", "plain-dir"));
  });
  it("lets VC_ARTIFACT_DIR override everything", () => {
    expect(artifactRoot(repo, { ...env, VC_ARTIFACT_DIR: "/x/y" })).toBe("/x/y");
  });
});
