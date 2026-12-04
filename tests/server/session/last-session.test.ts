import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { continueTarget, lastSessionPath, markHandedOver, readLastSession, resumeLine, writeLastSession, type LastSession } from "../../../src/server/session/last-session.js";
import { tempDir } from "../helpers.js";

const ID = "11111111-2222-3333-4444-555555555555";
const last = (over: Partial<LastSession> = {}): LastSession => ({ sessionId: ID, cwd: "/work/repo", trusted: false, handedOver: false, at: 1, ...over });

describe("server/last-session.ts", () => {
  it("writes atomically, mode 0600, and reads it back", () => {
    const root = tempDir();
    writeLastSession(root, last({ trusted: true }));
    writeLastSession(root, last({ trusted: false, at: 2 }));
    expect(readLastSession(root)).toEqual(last({ at: 2 }));
    expect(statSync(lastSessionPath(root)).mode & 0o777).toBe(0o600);
    expect(readdirSync(root + "/.visual-companion").filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("reads null when there is no file, or one vc did not write", () => {
    const root = tempDir();
    expect(readLastSession(root)).toBeNull();
    writeLastSession(root, last());
    writeFileSync(lastSessionPath(root), JSON.stringify({ sessionId: "../../etc", cwd: "/x" }));
    expect(readLastSession(root)).toBeNull();
    writeFileSync(lastSessionPath(root), "{half");
    expect(readLastSession(root)).toBeNull();
  });

  it("marks a hand-over only on the stored session", () => {
    const root = tempDir();
    writeLastSession(root, last());
    markHandedOver(root, "99999999-2222-3333-4444-555555555555");
    expect(readLastSession(root)?.handedOver).toBe(false);
    markHandedOver(root, ID);
    expect(readLastSession(root)?.handedOver).toBe(true);
  });

  it("--continue resumes in place with the stored trust, refuses another folder, and forks after a hand-over unless --force", () => {
    expect(continueTarget(last({ trusted: true }), "/work/repo", false)).toEqual({ sessionId: ID, cwd: "/work/repo", trusted: true, fork: false, note: null });
    expect(() => continueTarget(last(), "/work/other", false)).toThrow(/not here/);
    expect(() => continueTarget(null, "/work/repo", false)).toThrow(/no earlier vc session/);
    expect(continueTarget(last({ handedOver: true }), "/work/repo", false)).toMatchObject({ fork: true, trusted: true, note: expect.stringContaining("--force") });
    expect(continueTarget(last({ handedOver: true }), "/work/repo", true)).toMatchObject({ fork: false, trusted: false });
  });

  it("the resume line names vc --continue in the session's folder and the claude command", () => {
    const line = resumeLine(ID, "/work/my repo");
    expect(line).toContain("cd '/work/my repo' && vc --continue");
    expect(line).toContain(`claude --resume ${ID}`);
  });
});
