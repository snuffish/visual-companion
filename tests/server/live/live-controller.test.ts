import { describe, expect, it, vi } from "vitest";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { AUTO_ALLOWED_TOOLS, OPEN_LIVE_TOOL } from "../../../src/server/agent/permissions.js";
import { showScreenServer } from "../../../src/server/screens/show-screen.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { tempDir } from "../helpers.js";

function setup(ask: (origin: string) => Promise<boolean> = async () => true) {
  const files = new SessionFiles(tempDir(), "app-session");
  const hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => `http://127.0.0.1:1/cap/x/${id}/` });
  const got: ServerMsg[] = [];
  const client: Client = { send: (m) => got.push(m) };
  hub.connect(client);
  const targets: (string | null)[] = [];
  const askOrigin = vi.fn(ask);
  hub.live.configure({
    proxy: { origin: "http://127.0.0.1:7000", setTarget: (u) => targets.push(u ? u.origin : null), frameUrl: (u) => `http://127.0.0.1:7000${u.pathname}${u.search}` },
    reservedPorts: () => [4000, 4001, 7000],
    askOrigin,
  });
  return { hub, got, client, targets, askOrigin };
}

describe("LiveController: open_live and the user's URL", () => {
  it("asks once per origin when Claude opens it, treating localhost and 127.0.0.1 as one", async () => {
    const { hub, got, targets, askOrigin } = setup();
    const r = await hub.live.open("http://localhost:5173/settings?tab=2", "claude");
    expect(r).toMatchObject({ status: "opened", url: "http://localhost:5173/settings?tab=2", origin: "http://localhost:5173" });
    expect(askOrigin).toHaveBeenCalledWith("http://localhost:5173");
    expect(targets).toEqual(["http://localhost:5173"]);
    const card = got.find((m) => m.type === "live");
    expect(card).toEqual({ type: "live", live: { url: "http://127.0.0.1:7000/settings?tab=2", target: "http://localhost:5173/settings?tab=2", origin: "http://localhost:5173", rev: 1, by: "claude" } });
    await hub.live.open("http://127.0.0.1:5173/", "claude");
    expect(askOrigin).toHaveBeenCalledTimes(1);
    await hub.live.open("http://127.0.0.1:5174/", "claude");
    expect(askOrigin).toHaveBeenCalledTimes(2);
  });

  it("opens nothing when the user says no on the card", async () => {
    const { hub, targets } = setup(async () => false);
    await expect(hub.live.open("http://localhost:3000/", "claude")).rejects.toThrow(/did not allow/);
    expect(targets).toEqual([]);
    expect(hub.live.current()).toBeNull();
  });

  it("a URL the user typed needs no card: typing it is the approval", async () => {
    const { hub, client, got, askOrigin } = setup();
    hub.handle(client, { type: "open-live", url: "http://localhost:3000/" });
    await vi.waitFor(() => expect(hub.live.current()?.by).toBe("user"));
    expect(askOrigin).not.toHaveBeenCalled();
    hub.handle(client, { type: "close-live" });
    expect(hub.live.current()).toBeNull();
    expect(got.at(-1)).toEqual({ type: "live", live: null });
  });

  it("refuses off-machine URLs and vc's own ports from either side, before any card", async () => {
    const { hub, client, got, askOrigin, targets } = setup();
    await expect(hub.live.open("http://example.com/", "claude")).rejects.toThrow(/on this machine/);
    await expect(hub.live.open("http://127.0.0.1:4001/", "claude")).rejects.toThrow(/vc's own ports/);
    await expect(hub.live.open("http://localhost:7000/", "claude")).rejects.toThrow(/vc's own ports/);
    await expect(hub.live.open(42, "claude")).rejects.toThrow(/string/);
    hub.handle(client, { type: "open-live", url: "http://127.0.0.1:4000/" });
    await vi.waitFor(() => expect(got.some((m) => m.type === "error" && /own ports/.test(m.message))).toBe(true));
    expect(askOrigin).not.toHaveBeenCalled();
    expect(targets).toEqual([]);
  });

  it("the hello carries the open app; open_live is one of vc's auto-allowed tools", async () => {
    const { hub, got, client } = setup();
    await hub.live.open("http://localhost:3000/", "user");
    hub.connect(client);
    const hello = got.filter((m) => m.type === "hello").at(-1) as Extract<ServerMsg, { type: "hello" }>;
    expect(hello.live?.target).toBe("http://localhost:3000/");
    expect(AUTO_ALLOWED_TOOLS.has(OPEN_LIVE_TOOL)).toBe(true);
    const server = showScreenServer(hub.screens, { openLive: (url) => hub.live.open(url, "claude") });
    const tools = (server.instance as unknown as { _registeredTools: Record<string, unknown> })._registeredTools;
    expect(Object.keys(tools)).toContain("open_live");
  });
});
