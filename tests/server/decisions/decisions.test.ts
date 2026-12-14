import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { followedRecommendation, readResultsLog, renderDecisions } from "../../../src/server/decisions/decisions.js";
import { decisionLog } from "../../../src/server/decisions/decision-log.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

describe("server/decisions.ts", () => {
  it("renders picks with titles, the recommendation, the override, the commit and the message", () => {
    const md = renderDecisions([
      { screen: "layout.html", choices: ["a"], labels: { a: "Sidebar", b: "Toolbar" }, recommended: ["b"], followedRecommendation: false, head: "0123456789abcdef0123456789abcdef01234567", message: "Sidebar fits.\nKeep it narrow.", timestamp: 0 },
      { screen: "colors.html", choices: ["dark"], labels: { dark: "Dark" }, recommended: ["dark"], followedRecommendation: true, head: null, message: "" },
    ]);
    expect(md).toContain("## 1. layout.html");
    expect(md).toContain("- **Picked:** Sidebar (`a`)");
    expect(md).toContain("- **Recommended:** Toolbar (`b`) (**overridden**)");
    expect(md).toContain("- **Code at:** `0123456789ab`");
    expect(md).toContain("> Sidebar fits.\n> Keep it narrow.");
    expect(md).toContain("## 2. colors.html");
    expect(md).toContain("- **Recommended:** Dark (`dark`) (followed)");
    expect(md).toContain("- **Code at:** not a git checkout");
  });

  it("keeps decisions.md's title and intro by default; a vc show pick says it came from a terminal", () => {
    const md = renderDecisions([{ screen: "a.html", choices: ["x"], via: "vc show" }, { screen: "b.html", choices: [] }]);
    expect(md.startsWith("# Decisions\n\nOne entry per screen sent in this session, oldest first. vc writes this file from `results.jsonl`; edits are overwritten.\n\n## 1. a.html\n\n- **From:** a terminal session (`vc show`)\n- **Picked:** `x`")).toBe(true);
    expect(md.split("**From:**")).toHaveLength(2);
  });

  it("renders entries one level down without the title, and with another intro or none", () => {
    const md = renderDecisions([{ screen: "a.html", choices: [] }], { level: 3, intro: null });
    expect(md.startsWith("### 1. a.html\n")).toBe(true);
    expect(renderDecisions([], { intro: "Mine." })).toBe("# Decisions\n\nMine.\n\nNothing sent yet.\n");
  });

  it("skips typed lines: they are events, not picks", () => {
    const md = renderDecisions([{ type: "compare-approved", screen: "x.html", head: "abc" }, { screen: "a.html", choices: [] }]);
    expect(md).toContain("## 1. a.html");
    expect(md).not.toContain("x.html");
    expect(md).toContain("- **Picked:** no option");
  });

  it("writes decisions.md 0600 from results.jsonl, skipping torn and typed lines", () => {
    const files = new SessionFiles(tempDir(), "s1");
    const log = decisionLog(files);
    log.appendPick({ screen: "a.html", choices: ["x"] });
    log.appendEvent({ type: "compare-approved", screen: "a.html", head: "abc" });
    log.appendPick({ screen: "b.html", choices: ["y"] });
    expect(readResultsLog(files.dir)).toHaveLength(3);
    const path = files.dir + "/decisions.md";
    const md = readFileSync(path, "utf8");
    expect(md.indexOf("## 1. a.html")).toBeLessThan(md.indexOf("## 2. b.html"));
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("followedRecommendation: null without a recommendation or a pick", () => {
    expect(followedRecommendation(["a"], undefined)).toBeNull();
    expect(followedRecommendation([], ["a"])).toBeNull();
    expect(followedRecommendation(["a"], ["a"])).toBe(true);
    expect(followedRecommendation(["a", "b"], ["a"])).toBe(false);
  });

  it("lists parts mixed in from other options", () => {
    const md = renderDecisions([{ screen: "h.html", choices: ["b"], mix: { header: "c", footer: "a" }, labels: { b: "Split", c: "Tabbed" } }]);
    expect(md).toContain("- **Mixed in:** header from Tabbed (`c`), footer from `a`");
  });

  it("lists a deferred or delegated answer and a score table, best total first", () => {
    const md = renderDecisions([
      { screen: "s.html", choices: [], verdict: "delegate", scores: { a: { Effort: 2, Fit: 3 }, b: { Effort: 5, Fit: 4 } }, labels: { b: "Split | wide" } },
    ]);
    expect(md).toContain("- **Answer:** **Delegated**: someone else decides (see the message)");
    expect(md).toContain("| Option | Effort | Fit | Total |");
    expect(md.indexOf("Split \\| wide (`b`) | 5 | 4 | 9 |")).toBeGreaterThan(-1);
    expect(md.indexOf("| `b`") === -1 && md.indexOf("Split") < md.indexOf("| `a` | 2 | 3 | 5 |")).toBe(true);
  });
});

