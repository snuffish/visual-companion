import { describe, expect, it } from "vitest";
import { total } from "../src/orders/cart.js";
import { formatCents } from "../src/shared/format.js";

describe("cart", () => {
  it("totals price times quantity", () => {
    expect(total([{ priceCents: 1200, qty: 2 }, { priceCents: 50, qty: 1 }])).toBe(2450);
  });
  it("formats cents", () => {
    expect(formatCents(2450)).toBe("$24.50");
  });
});
