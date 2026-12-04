import { describe, expect, it } from "vitest";
import { checkScreenResult } from "../../../src/server/session/caps.js";
import { renderDecisions } from "../../../src/server/decisions/decisions.js";
import { buildRecord } from "../../../src/server/decisions/decision-record.js";
import { renderRecordMd } from "../../../src/server/decisions/records.js";
import { carriedFields, checkResultFields, FIELD_VIEWS, htmlParts, logParts, namedChoices, RESULT_FIELDS, summaryParts } from "../../../src/shared/result-fields.js";

const kit = { esc: (s: string) => s.replace(/</g, "&lt;"), named: (v: string) => v, image: () => null };

describe("shared/result-fields.ts", () => {
  it("lists each optional field once", () => {
    const names = RESULT_FIELDS.map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(["mix", "mixSeen", "verdict", "drawings", "scores", "edits", "tokens", "viewport", "theme", "acceptedDefault", "confidence"]);
  });

  it("the runtime's views list the same fields in the same order", () => {
    expect(Object.keys(FIELD_VIEWS)).toEqual(RESULT_FIELDS.map((f) => f.name));
  });

  it("checks only the fields present and drops empty ones", () => {
    expect(checkResultFields({})).toEqual({});
    expect(checkResultFields({ mix: {}, scores: {}, drawings: [], verdict: "decide" })).toEqual({});
    expect(checkResultFields({ mix: { header: "b" }, verdict: "defer" })).toEqual({ mix: { header: "b" }, verdict: "defer" });
    expect(() => checkResultFields({ verdict: "maybe" })).toThrow(/verdict/);
  });

  it("carries mix, scores, edits and tokens, not verdict, drawings, viewport or theme", () => {
    const v = { mix: { header: "b" }, scores: { a: { speed: 3 } }, verdict: "defer" as const, drawings: [] };
    expect(carriedFields(v)).toEqual({ mix: { header: "b" }, scores: { a: { speed: 3 } } });
    expect(RESULT_FIELDS.filter((f) => f.carries).map((f) => f.name)).toEqual(["mix", "scores", "edits", "tokens"]);
  });

  it("names the options a mix or a score mentions, so labels may title them", () => {
    expect(namedChoices({ mix: { header: "c" }, scores: { a: { x: 1 } } }).sort()).toEqual(["a", "c"]);
    const r = checkScreenResult({ choices: [], mix: { header: "c" }, labels: { c: "Tabbed" } });
    expect(r.ok && r.value.labels).toEqual({ c: "Tabbed" });
  });

  it("gives footer parts by slot", () => {
    const s = { mix: { header: "c" }, drawings: [{}, {}], scores: { a: {} } };
    expect(summaryParts(s, "pick", (c) => c.toUpperCase())).toEqual(["header from C"]);
    expect(summaryParts(s, "end", (c) => c)).toEqual(["2 drawings", "1 option scored"]);
  });

  it("leaves the verdict out of a decision record but not out of decisions.md", () => {
    const p = { mix: { header: "c" }, verdict: "defer" as const, labels: { c: "Tabbed" } };
    expect(logParts(p).items).toEqual(["- **Mixed in:** header from Tabbed (`c`)", "- **Answer:** **Deferred**: decide later"]);
    expect(logParts(p, { record: true }).items).toEqual(["- **Mixed in:** header from Tabbed (`c`)"]);
  });

  it("puts score tables after the message in decisions.md and under a heading in the record", () => {
    const pick = { screen: "s.html", choices: ["a"], scores: { a: { speed: 4 } }, message: "why" };
    const md = renderDecisions([pick]);
    expect(md.indexOf("> why")).toBeLessThan(md.indexOf("| Option | speed | Total |"));
    const contract = { screen: "s.html", version: 1, state: "approved" as const, reminded: false, file: "c.html", rows: [], updatedAt: 1, session: null };
    const mockup = { screen: "s.html", contractVersion: 1, path: null };
    const rec = renderRecordMd(buildRecord({ id: "0001", contract, pick, approved: null, session: null, date: new Date(0), files: [], mockup }), "0001-s.json");
    expect(rec).toContain("### Scores\n\n| Option | speed | Total |");
  });

  it("renders export HTML into item, block and tail slots", () => {
    const h = htmlParts({ mix: { header: "c" }, scores: { a: { x: 2 } }, drawings: [{ note: "<b>", elements: [], x: 0, y: 0, w: 1, h: 1, width: 10 }] }, kit);
    expect(h.items).toEqual(["<li><b>Mixed in:</b> header from <code>c</code></li>"]);
    expect(h.blocks[0]).toContain('<table class="scores">');
    expect(h.tails[0]).toContain("&lt;b>");
  });

  it("checks edits, titles their options, and renders them in every output", () => {
    const edit = { selector: "#save", choice: "b", before: "Save", after: "Save changes" };
    expect(checkResultFields({ edits: [edit] })).toEqual({ edits: [edit] });
    expect(checkResultFields({ edits: [] })).toEqual({});
    expect(() => checkResultFields({ edits: [{ selector: "#x", before: "a" }] })).toThrow(/edit 1 after/);
    expect(() => checkResultFields({ edits: Array.from({ length: 51 }, () => edit) })).toThrow(/more than 50/);
    const r = checkScreenResult({ choices: [], edits: [edit], labels: { b: "Split" } });
    expect(r.ok && r.value.labels).toEqual({ b: "Split" });
    expect(summaryParts({ edits: [edit, edit] }, "end", (c) => c)).toEqual(["2 edits"]);
    const md = renderDecisions([{ screen: "s.html", choices: ["b"], edits: [edit] }]);
    expect(md).toContain("- “Save” → “Save changes” (`#save`, option `b`)");
    expect(htmlParts({ edits: [{ ...edit, after: "<b>" }] }, kit).blocks[0]).toContain("<s>Save</s> → <b>&lt;b></b>");
    expect(carriedFields({ edits: [edit] })).toEqual({ edits: [edit] });
  });

  it("checks tokens, viewport and theme, and lists them in the logs", () => {
    expect(checkResultFields({ tokens: { "--accent": "#2a6", "--radius": "10px" }, viewport: 360, theme: "dark" })).toEqual({ tokens: { "--accent": "#2a6", "--radius": "10px" }, viewport: 360, theme: "dark" });
    expect(checkResultFields({ theme: "light", tokens: {} })).toEqual({});
    expect(() => checkResultFields({ tokens: { accent: "red" } })).toThrow(/custom property/);
    expect(() => checkResultFields({ tokens: { "--x": "red; background: url(x)" } })).toThrow(/one CSS value/);
    expect(() => checkResultFields({ tokens: { "--x": "}" } })).toThrow(/one CSS value/);
    expect(() => checkResultFields({ viewport: 12.5 })).toThrow(/viewport/);
    expect(() => checkResultFields({ theme: "sepia" })).toThrow(/theme/);
    expect(summaryParts({ tokens: { "--a": "1" }, viewport: 360, theme: "dark" }, "end", (c) => c)).toEqual(["1 token", "360 px", "dark"]);
    const md = renderDecisions([{ screen: "s.html", choices: ["b"], tokens: { "--accent": "#2a6" }, viewport: 768, theme: "dark" }]);
    expect(md).toContain("- **Tokens:** `--accent: #2a6`");
    expect(md).toContain("- **Viewport:** 768 px wide");
    expect(md).toContain("- **Theme:** dark");
  });
});
