import { describe, expect, it } from "vitest";
import { checkScreenResult } from "../../../src/server/session/caps.js";
import { CAPS } from "../../../src/shared/protocol.js";

describe("server/caps.ts labels and recommended", () => {
  it("accepts titles for picked and recommended choices", () => {
    const r = checkScreenResult({ choices: ["a"], recommended: ["b"], labels: { a: "Sidebar", b: "Toolbar" } });
    expect(r).toEqual({
      ok: true,
      value: { choices: ["a"], fields: {}, ranks: {}, sliders: {}, comments: [], message: "", recommended: ["b"], labels: { a: "Sidebar", b: "Toolbar" } },
    });
  });

  it("leaves both out when the browser sent neither", () => {
    const r = checkScreenResult({ choices: ["a"] });
    expect(r.ok && Object.keys(r.value)).toEqual(["choices", "fields", "ranks", "sliders", "comments", "message"]);
  });

  it("rejects a title for a choice that was neither picked nor recommended", () => {
    expect(checkScreenResult({ choices: ["a"], labels: { approve: "Approve" } })).toMatchObject({ ok: false, error: expect.stringMatching(/approve/) });
  });

  it("rejects oversize or malformed titles and recommendations", () => {
    expect(checkScreenResult({ choices: ["a"], labels: { a: "x".repeat(CAPS.label + 1) } }).ok).toBe(false);
    expect(checkScreenResult({ choices: ["a"], labels: { a: 3 } }).ok).toBe(false);
    expect(checkScreenResult({ choices: ["a"], labels: ["a"] }).ok).toBe(false);
    expect(checkScreenResult({ recommended: "b" }).ok).toBe(false);
    expect(checkScreenResult({ recommended: ["x".repeat(CAPS.label + 1)] }).ok).toBe(false);
    expect(checkScreenResult({ recommended: Array.from({ length: CAPS.entries + 1 }, (_, i) => `r${i}`) }).ok).toBe(false);
  });
});

describe("server/caps.ts mix and comment anchors", () => {
  it("keeps the mix and a comment's choice and part, and allows their titles", () => {
    const r = checkScreenResult({
      choices: ["a"],
      mix: { header: "c" },
      comments: [{ selector: "#h", note: "n", choice: "b", part: "header" }],
      labels: { a: "A", b: "B", c: "C" },
    });
    expect(r.ok && r.value).toMatchObject({ mix: { header: "c" }, comments: [{ selector: "#h", note: "n", choice: "b", part: "header" }], labels: { a: "A", b: "B", c: "C" } });
  });

  it("leaves an empty mix out and rejects malformed ones", () => {
    const r = checkScreenResult({ choices: [], mix: {} });
    expect(r.ok && "mix" in r.value).toBe(false);
    expect(checkScreenResult({ mix: { header: 3 } }).ok).toBe(false);
    expect(checkScreenResult({ mix: ["a"] }).ok).toBe(false);
    expect(checkScreenResult({ comments: [{ selector: "#h", note: "", choice: 1 }] }).ok).toBe(false);
  });
});

describe("server/caps.ts scores and verdict", () => {
  it("keeps whole-number scores 1 to 10 and titles for scored options", () => {
    const r = checkScreenResult({ choices: [], scores: { a: { Effort: 3 } }, labels: { a: "Plain" }, verdict: "defer" });
    expect(r.ok && r.value).toMatchObject({ scores: { a: { Effort: 3 } }, labels: { a: "Plain" }, verdict: "defer" });
  });
  it("drops verdict decide and rejects bad scores and verdicts", () => {
    const r = checkScreenResult({ verdict: "decide" });
    expect(r.ok && "verdict" in r.value).toBe(false);
    expect(checkScreenResult({ verdict: "later" }).ok).toBe(false);
    expect(checkScreenResult({ scores: { a: { Effort: 11 } } }).ok).toBe(false);
    expect(checkScreenResult({ scores: { a: { Effort: 2.5 } } }).ok).toBe(false);
    expect(checkScreenResult({ scores: { a: 3 } }).ok).toBe(false);
  });
});

