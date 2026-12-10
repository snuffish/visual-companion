import { describe, expect, it } from "vitest";
import { appLinkCommand, browserCommand } from "../../../src/server/cli/open.js";

describe("server/open.ts browserCommand", () => {
  it("passes the URL as one argv element", () => {
    const url = "http://127.0.0.1:1/?key=a;rm -rf ~";
    expect(browserCommand(url, "linux", "6.1", { DISPLAY: ":0" })).toEqual({ bin: "xdg-open", args: [url] });
    expect(browserCommand(url, "darwin", "", {})).toEqual({ bin: "open", args: [url] });
    expect(browserCommand(url, "linux", "6.1", {})).toBeNull();
    expect(browserCommand(url, "linux", "6.1", { VC_BROWSER: "brave" })).toEqual({ bin: "brave", args: [url] });
  });
});

describe("server/open.ts appLinkCommand", () => {
  it("hands a claude:// link to the OS handler, never to VC_BROWSER", () => {
    const url = "claude://resume?session=11111111-2222-3333-4444-555555555555";
    expect(appLinkCommand(url, "linux", "6.1", { DISPLAY: ":0", VC_BROWSER: "brave" })).toEqual({ bin: "xdg-open", args: [url] });
    expect(appLinkCommand(url, "darwin", "", { VC_BROWSER: "brave" })).toEqual({ bin: "open", args: [url] });
    expect(appLinkCommand(url, "linux", "6.1", { VC_BROWSER: "brave" })).toBeNull();
  });
});
