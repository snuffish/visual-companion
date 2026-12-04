import assert from "node:assert/strict";
import { cartTotal, formatCents } from "../src/shared/price.js";

assert.equal(cartTotal([{ priceCents: 1200, qty: 2 }, { priceCents: 50, qty: 1 }]), 2450);
assert.equal(formatCents(2450), "$24.50");
console.log("price: ok");
