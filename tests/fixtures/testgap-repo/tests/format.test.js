import { describe, expect, it } from "vitest";
import { money } from "../src/billing/format.js";

describe("money", () => {
  it("formats cents", () => {
    expect(money(1999)).toBe("19.99");
    expect(money(-5)).toBe("-0.05");
  });
});
