import { describe, expect, it } from "vitest";
import { sign, verify } from "../src/auth/token.js";

describe("token", () => {
  it("verifies what it signed and rejects a changed one", () => {
    const t = sign({ user: 1 }, "s");
    expect(verify(t, "s")).toEqual({ user: 1 });
    expect(verify(t.replace(/.$/, "x"), "s")).toBeNull();
  });
});
