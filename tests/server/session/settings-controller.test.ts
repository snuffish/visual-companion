import { describe, expect, it } from "vitest";
import { Hub, type AgentLike, type Client, type SessionControl } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const MODELS = [{ value: "sonnet", displayName: "Sonnet", description: "", resolvedModel: null, efforts: ["low" as const] }];

describe("server/session/settings-controller.ts", () => {
  it("a refused change does not undo another change that landed while it waited", async () => {
    let refuse: (e: Error) => void = () => {};
    const control: SessionControl = {
      setModel: () => new Promise<void>((_ok, fail) => (refuse = fail)),
      setMode: async (m) => m,
      setEffort: async () => {},
      models: async () => MODELS,
    };
    const hub = new Hub({ files: new SessionFiles(tempDir(), "s1"), context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, settings: { mode: "plan" } });
    const agent: AgentLike = { send: () => {}, interrupt: async () => {}, close: () => {}, sessionId: null, isClosed: false, control };
    hub.attachAgent(agent);
    const got: ServerMsg[] = [];
    const a: Client = { send: (m) => got.push(m) };
    hub.connect(a);
    const flush = () => new Promise((r) => setTimeout(r, 0));
    await flush();
    hub.handle(a, { type: "set-model", model: "sonnet" });
    await flush();
    hub.handle(a, { type: "set-mode", mode: "acceptEdits" });
    await flush();
    refuse(new Error("model not available on your plan"));
    await flush();
    expect(hub.sessionSettings()).toMatchObject({ model: null, mode: "acceptEdits" });
    const last = got.filter((m) => m.type === "session-settings").at(-1) as Extract<ServerMsg, { type: "session-settings" }>;
    expect(last.settings).toMatchObject({ model: null, mode: "acceptEdits" });
    expect(got.at(-1)).toEqual({ type: "error", message: "model not available on your plan" });
  });
});
