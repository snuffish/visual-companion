import { describe, expect, it } from "vitest";
import { whyRecords } from "../../../src/web/panes/LivePane";

const rec = (id: string, rows: { id: string; label: string; selector?: string }[]) => ({ id, topic: "t", picked: [], recommended: [], followed: null, mockup: false, rows });

describe("whyRecords (D7)", () => {
  it("by source: as sent; by selector: only records the frame hit, with only the rows hit; null until the frame answers", () => {
    const a = rec("0001", [
      { id: "save", label: "Save", selector: ".save" },
      { id: "go", label: "Go", selector: "#go" },
    ]);
    const b = rec("0002", [{ id: "x", label: "X", selector: ".x" }]);
    expect(whyRecords({ via: "source", records: [a], note: null }, undefined)).toEqual([a]);
    expect(whyRecords({ via: "selector", records: [a, b], note: null }, undefined)).toBeNull();
    expect(whyRecords({ via: "selector", records: [a, b], note: null }, ["0001:go", "9999:x"])).toEqual([{ ...a, rows: [a.rows[1]] }]);
    expect(whyRecords({ via: "selector", records: [a, b], note: null }, [])).toEqual([]);
  });
});
