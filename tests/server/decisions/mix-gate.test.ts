import { describe, expect, it } from "vitest";
import { mixGateReason, pendingMix } from "../../../src/server/decisions/mix-gate.js";

const mixed = { screen: "layout.html", choices: ["b"], mix: { header: "c" } };

describe("server/decisions/mix-gate.ts pendingMix", () => {
  it("the last pick with a mix is pending; an empty mix is not", () => {
    expect(pendingMix([mixed])).toEqual({ screen: "layout.html", mix: { header: "c" } });
    expect(pendingMix([{ screen: "layout.html", choices: ["b"], mix: {} }])).toBeNull();
    expect(pendingMix([{ screen: "layout.html", choices: ["b"] }])).toBeNull();
  });

  it("a later -v2 plain send clears it", () => {
    expect(pendingMix([mixed, { screen: "layout-v2.html", choices: ["b"] }])).toBeNull();
  });

  it("a later send that replaces it clears it, also through a chain of versions", () => {
    expect(pendingMix([mixed, { screen: "combined.html", replaces: "layout.html", choices: ["b"] }])).toBeNull();
    const chain = [mixed, { screen: "step.html", replaces: "layout.html", verdict: "defer" }, { screen: "final.html", replaces: "step.html" }];
    expect(pendingMix(chain)).toBeNull();
  });

  it("an unrelated screen, a re-send of the same file, and vc's own screens leave it pending", () => {
    expect(pendingMix([mixed, { screen: "settings.html", choices: ["a"] }])).not.toBeNull();
    expect(pendingMix([mixed, { screen: "layout.html", choices: ["b"] }])).not.toBeNull();
    expect(pendingMix([mixed, { screen: "contract-layout-v2.html" }, { screen: "compare-layout-v2.html" }])).not.toBeNull();
  });

  it("a later version sent with a defer or delegate verdict leaves it pending", () => {
    expect(pendingMix([mixed, { screen: "layout-v2.html", verdict: "defer" }])).not.toBeNull();
    expect(pendingMix([mixed, { screen: "layout-v2.html", verdict: "delegate" }])).not.toBeNull();
  });

  it("a mix sent with mixSeen (looked at combined in the screen) is not pending, and clears earlier versions", () => {
    expect(pendingMix([{ ...mixed, mixSeen: true }])).toBeNull();
    expect(pendingMix([mixed, { screen: "layout-v2.html", choices: ["b"], mix: { header: "c" }, mixSeen: true }])).toBeNull();
    // Re-sending the same file seen combined clears it as well: the user has now seen it.
    expect(pendingMix([mixed, { ...mixed, mixSeen: true }])).toBeNull();
    // Another screen seen combined leaves this one pending.
    expect(pendingMix([mixed, { screen: "other.html", choices: ["a"], mix: { x: "b" }, mixSeen: true }])).toEqual({ screen: "layout.html", mix: { header: "c" } });
    // Deferred is not a decision to build, seen or not.
    expect(pendingMix([{ ...mixed, mixSeen: true, verdict: "defer" }])).not.toBeNull();
  });

  it("a later version with its own mix moves the gate to that version", () => {
    expect(pendingMix([mixed, { screen: "layout-v2.html", mix: { footer: "a" } }])).toEqual({ screen: "layout-v2.html", mix: { footer: "a" } });
  });

  it("a mix-waived line clears its screen only; other type lines are ignored", () => {
    expect(pendingMix([mixed, { type: "mix-waived", screen: "layout.html" }])).toBeNull();
    expect(pendingMix([mixed, { type: "mix-waived", screen: "other.html" }])).not.toBeNull();
    expect(pendingMix([mixed, { type: "compare-approved", screen: "layout.html" }])).not.toBeNull();
    expect(pendingMix([{ type: "something", screen: "x.html", mix: { a: "b" } }])).toBeNull();
  });

  it("with two open mixes, clearing the newer one shows the older", () => {
    const two = [mixed, { screen: "nav.html", mix: { menu: "b" } }];
    expect(pendingMix(two)?.screen).toBe("nav.html");
    expect(pendingMix([...two, { screen: "nav-v2.html" }])?.screen).toBe("layout.html");
  });
});

describe("server/decisions/mix-gate.ts mixGateReason", () => {
  it("names the screen, each mixed part, the next version and the waiver tool", () => {
    const r = mixGateReason({ screen: "layout-v2.html", mix: { header: "c", footer: "a" } });
    expect(r).toContain("layout-v2.html");
    expect(r).toContain("header from `c`");
    expect(r).toContain("footer from `a`");
    expect(r).toContain("layout-v3.html");
    expect(r).toContain("mcp__vc__skip_combined_mockup");
  });

  it("asks for a free version when the next one is taken", () => {
    const taken = new Set(["layout-v3.html"]);
    const r = mixGateReason({ screen: "layout-v2.html", mix: { header: "c" } }, (name) => taken.has(name));
    expect(r).toContain("`layout-v4.html`");
    expect(r).not.toContain("`layout-v3.html`");
  });
});
