// Fails on the fixture's bug: run `node cart.test.mjs` in a copy of this folder.
import assert from "node:assert/strict";
import { total } from "./cart.js";

assert.equal(total([{ price: 5, qty: 2 }]), 10, "one item");
assert.equal(total([{ price: 5, qty: 2 }, { price: 3, qty: 1 }]), 13, "two items");
console.log("ok");
