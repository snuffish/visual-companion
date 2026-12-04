import assert from "node:assert/strict";
import { test } from "node:test";

test("the routes load", async () => {
  const { app } = await import("../src/app.js");
  assert.equal(typeof app.listen, "function");
});
