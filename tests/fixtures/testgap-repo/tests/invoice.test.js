import { describe, expect, it } from "vitest";
import { invoiceTotal } from "../src/billing/invoice.js";

describe("invoiceTotal", () => {
  it("adds Swedish VAT to the lines", () => {
    expect(invoiceTotal([{ priceCents: 1000, qty: 2 }], "se")).toBe(2500);
  });
});
