import { describe, expect, it } from "vitest";
import { browserCommand } from "../../../src/server/cli/open.js";

describe("server/open.ts browserCommand", () => {
  it("passes the URL as one argv element", () => {
    const url = "http://127.0.0.1:1/?key=a;rm -rf ~";
    expect(browserCommand(url, "linux", "6.1", { DISPLAY: ":0" })).toEqual({ bin: "xdg-open", args: [url] });
    expect(browserCommand(url, "darwin", "", {})).toEqual({ bin: "open", args: [url] });
    expect(browserCommand(url, "linux", "6.1", {})).toBeNull();
    expect(browserCommand(url, "linux", "6.1", { VC_BROWSER: "brave" })).toEqual({ bin: "brave", args: [url] });
  });
});
