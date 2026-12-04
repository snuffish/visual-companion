import { describe, expect, it, vi } from "vitest";
import { userContent } from "../../../src/server/agent/agent.js";
import { checkImages, checkMessage } from "../../../src/server/session/caps.js";
import { Hub } from "../../../src/server/session/hub.js";
import { CAPS } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { Transcript } from "../../../src/server/agent/transcript.js";
import { tempDir } from "../helpers.js";

const png = { mimeType: "image/png", data: "iVBORw0KGgo=" };

describe("pasted images", () => {
  it("checkImages accepts known types and rejects bad type, base64, count and size", () => {
    expect(checkImages(undefined)).toEqual({ ok: true, value: [] });
    expect(checkImages([png])).toEqual({ ok: true, value: [png] });
    expect(checkImages([{ ...png, mimeType: "image/svg+xml" }]).ok).toBe(false);
    expect(checkImages([{ ...png, data: "not base64!" }]).ok).toBe(false);
    expect(checkImages(Array(CAPS.images + 1).fill(png)).ok).toBe(false);
    expect(checkImages([{ ...png, data: "A".repeat(CAPS.imageChars + 4) }]).ok).toBe(false);
    const big = { ...png, data: "A".repeat(CAPS.imageChars - 4) };
    expect(checkImages([big, big]).ok).toBe(false);
  });

  it("checkMessage allows empty text only when images come along", () => {
    expect(checkMessage("", true)).toEqual({ ok: true, value: "" });
    expect(checkMessage("", false).ok).toBe(false);
  });

  it("the agent gets image blocks before the text", () => {
    expect(userContent("hi", [])).toBe("hi");
    expect(userContent("look", [png])).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/png", data: png.data } },
      { type: "text", text: "look" },
    ]);
  });

  it("the transcript keeps the image parts of the user message", () => {
    const t = new Transcript();
    t.addUser("look", [png]);
    const [msg] = t.snapshot() as { role: string; parts: { type: string }[] }[];
    expect(msg!.parts.map((p) => p.type)).toEqual(["image", "text"]);
  });

  it("the hub passes images to the agent and rejects bad ones", () => {
    const hub = new Hub({ files: new SessionFiles(tempDir(), "s1"), context: { cwd: "/r", forkOf: null, sessionId: null }, screenUrl: (id) => id });
    const send = vi.fn();
    hub.attachAgent({ sessionId: null, send, interrupt: async () => {}, close: () => {} });
    const got: unknown[] = [];
    const client = { send: (m: unknown) => void got.push(m) };
    hub.handle(client, { type: "send", text: "", images: [png] });
    expect(send).toHaveBeenCalledWith("", undefined, [png], expect.any(String));
    hub.handle(client, { type: "send", text: "x", images: [{ mimeType: "text/html", data: "AA==" }] });
    expect(got.at(-1)).toMatchObject({ type: "error" });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
