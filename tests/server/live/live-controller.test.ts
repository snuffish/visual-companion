import { describe, expect, it, vi } from "vitest";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { AUTO_ALLOWED_TOOLS, OPEN_LIVE_TOOL } from "../../../src/server/agent/permissions.js";
import { showScreenServer } from "../../../src/server/screens/show-screen.js";
import type { ImageInput, ServerMsg } from "../../../src/shared/protocol.js";
import type { LiveDeps } from "../../../src/server/session/live-controller.js";
import type { RouteGate } from "../../../src/server/live/live-proxy.js";
import { notesMessage } from "../../../src/server/screens/answer.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../helpers.js";

function setup(ask: (origin: string) => Promise<boolean> = async () => true, crop?: LiveDeps["crop"]) {
  const files = new SessionFiles(tempDir(), "app-session");
  const hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => `http://127.0.0.1:1/cap/x/${id}/` });
  const got: ServerMsg[] = [];
  const client: Client = { send: (m) => got.push(m) };
  hub.connect(client);
  const targets: (string | null)[] = [];
  const askOrigin = vi.fn(ask);
  let gate: RouteGate | null = null;
  hub.live.configure({
    proxy: { origin: "http://127.0.0.1:7000", setTarget: (u) => targets.push(u ? u.origin : null), frameUrl: (u) => `http://127.0.0.1:7000${u.pathname}${u.search}`, setRouteGate: (g) => (gate = g) },
    reservedPorts: () => [4000, 4001, 7000],
    askOrigin,
    ...(crop ? { crop } : {}),
  });
  const sends: { text: string; images: ImageInput[] }[] = [];
  hub.attachAgent({ sessionId: null, isClosed: false, send: (text: string, _r?: string, images: ImageInput[] = []) => sends.push({ text, images }), interrupt: async () => {}, close: () => {} } as never);
  return { hub, got, client, targets, askOrigin, sends, files, gate: () => gate! };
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

const EL = { selector: "body > main > h1", text: "Welcome", html: "<h1>Welcome</h1>", styles: { color: "rgb(0, 0, 0)" }, source: { file: "src/Home.tsx", line: 3, via: "data-source" } };
const pick = (id: string, url = "http://127.0.0.1:7000/") => ({ kind: "pick", id, url, note: "", element: EL });
const box = (id: string, url = "http://127.0.0.1:7000/") => ({ kind: "draw", id, url, note: "too tight", drawing: { x: 10, y: 20, w: 100, h: 40, width: 1280, note: "too tight", elements: [] }, elements: [EL] });

describe("LiveController: the app's other local servers", () => {
  it("routes nothing until an app is open, then asks once per origin, however many calls wait", async () => {
    let answer!: (ok: boolean) => void;
    const { hub, gate, askOrigin } = setup(() => new Promise<boolean>((r) => (answer = r)));
    expect(await gate()(new URL("http://localhost:5033"))).toBe(false);
    expect(askOrigin).not.toHaveBeenCalled();
    await hub.live.open("http://localhost:5681/", "user");
    const calls = [gate()(new URL("http://localhost:5033")), gate()(new URL("http://127.0.0.1:5033"))];
    expect(askOrigin).toHaveBeenCalledTimes(1);
    expect(askOrigin).toHaveBeenCalledWith("http://localhost:5033");
    answer(true);
    expect(await Promise.all(calls)).toEqual([true, true]);
    expect(await gate()(new URL("http://localhost:5033"))).toBe(true);
    expect(askOrigin).toHaveBeenCalledTimes(1);
  });

  it("a routed origin still asks on a card when Claude opens it", async () => {
    const { hub, gate, askOrigin } = setup();
    await hub.live.open("http://localhost:5681/", "user");
    expect(await gate()(new URL("http://localhost:5033"))).toBe(true);
    expect(askOrigin).toHaveBeenCalledTimes(1);
    await hub.live.open("http://127.0.0.1:5033/", "claude");
    expect(askOrigin).toHaveBeenCalledTimes(2);
    expect(askOrigin).toHaveBeenLastCalledWith("http://127.0.0.1:5033");
  });

  it("an origin opened in the pane still asks before the app may call it", async () => {
    const { hub, gate, askOrigin } = setup();
    await hub.live.open("http://localhost:5033/", "user");
    await hub.live.open("http://localhost:5681/", "user");
    expect(askOrigin).not.toHaveBeenCalled();
    expect(await gate()(new URL("http://localhost:5033"))).toBe(true);
    expect(askOrigin).toHaveBeenCalledWith("http://localhost:5033");
  });

  it("a refusal holds until the app is opened again", async () => {
    const { hub, gate, askOrigin } = setup(async () => false);
    await hub.live.open("http://localhost:5681/", "user");
    expect(await gate()(new URL("http://localhost:5033"))).toBe(false);
    expect(await gate()(new URL("http://localhost:5033"))).toBe(false);
    expect(askOrigin).toHaveBeenCalledTimes(1);
    await hub.live.open("http://localhost:5681/", "user");
    expect(await gate()(new URL("http://localhost:5033"))).toBe(false);
    expect(askOrigin).toHaveBeenCalledTimes(2);
  });
});

describe("LiveController: Send from the Live pane", () => {
  it("checks every note again, maps it to the app's URL, crops drawings and sends one chat message", async () => {
    const crop = vi.fn(async (_url: string, shapes: unknown[]) => ({ shapes: shapes.map((s) => ({ drawing: { ...(s as object), image: "/tmp/x.png" } as never, png: "iVBORw0KGgo=" })) }));
    const { hub, client, got, sends, files } = setup(undefined, crop);
    await hub.live.open("http://localhost:5173/", "user");
    hub.handle(client, { type: "live-submit", annotations: [pick("pick-1"), box("draw-1", "http://127.0.0.1:7000/settings?x=1")], message: "Tidy it" });
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    expect(crop).toHaveBeenCalledWith("http://localhost:5173/settings?x=1", [expect.objectContaining({ w: 100 })]);
    expect(sends[0]!.text).toContain("on their running app at http://localhost:5173:");
    expect(sends[0]!.text).toContain("1. Picked on http://localhost:5173/");
    expect(sends[0]!.text).toContain('2. Boxed an area on http://localhost:5173/settings?x=1: "too tight"');
    expect(sends[0]!.text).toContain("image 1 below");
    expect(sends[0]!.images).toEqual([{ mimeType: "image/png", data: "iVBORw0KGgo=" }]);
    expect(got.filter((m) => m.type === "live-sent")).toEqual([{ type: "live-sent", count: 2 }]);
    expect(readFileSync(join(files.dir, "events"), "utf8")).toContain('"type":"live-notes"');
  });

  it("refuses a note from another origin, a malformed one, too many, or with no app open; nothing is sent", async () => {
    const { hub, client, got, sends } = setup();
    const errors = () => got.filter((m): m is Extract<ServerMsg, { type: "error" }> => m.type === "error").map((m) => m.message);
    hub.handle(client, { type: "live-submit", annotations: [pick("pick-1")], message: "" });
    await vi.waitFor(() => expect(errors().at(-1)).toMatch(/No app is open/));
    await hub.live.open("http://localhost:5173/", "user");
    hub.handle(client, { type: "live-submit", annotations: [pick("pick-1", "http://localhost:5173/")], message: "" });
    await vi.waitFor(() => expect(errors().at(-1)).toMatch(/malformed or from another page/));
    hub.handle(client, { type: "live-submit", annotations: [{ ...pick("pick-1"), kind: "approve" }], message: "" });
    await vi.waitFor(() => expect(errors()).toHaveLength(3));
    hub.handle(client, { type: "live-submit", annotations: Array.from({ length: 51 }, (_, i) => pick(`pick-${i}`)), message: "" });
    await vi.waitFor(() => expect(errors().at(-1)).toMatch(/at most 50/));
    hub.handle(client, { type: "live-submit", annotations: [], message: "  " });
    await vi.waitFor(() => expect(errors().at(-1)).toMatch(/Nothing to send/));
    expect(sends).toHaveLength(0);
    // A note alone is fine.
    hub.handle(client, { type: "live-submit", annotations: [], message: "The header is too tall" });
    await vi.waitFor(() => expect(sends).toHaveLength(1));
  });

  it("says when the drawn areas could not be cropped, and still sends", async () => {
    const { hub, client, sends } = setup(undefined, async () => {
      throw new Error("No Chrome");
    });
    await hub.live.open("http://localhost:5173/", "user");
    hub.handle(client, { type: "live-submit", annotations: [box("draw-1")], message: "" });
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]!.text).toContain("could not be cropped: No Chrome");
    expect(sends[0]!.images).toEqual([]);
  });

  it("the text names the element's source, the arrow ends and the HTML", () => {
    const { text } = notesMessage({
      kind: "live-notes",
      origin: "http://localhost:3000",
      items: [
        { kind: "comment", id: "c", url: "http://localhost:3000/a", note: " bigger ", element: EL },
        { kind: "draw", id: "d", url: "http://localhost:3000/a", note: "", drawing: { kind: "mark", x: 0, y: 0, w: 5, h: 5, width: 800, note: "", elements: [], arrows: [{ from: [0, 0], to: [5, 5], fromElement: "#a", toElement: "#b" }] }, elements: [] },
      ],
      message: "",
      imageOf: [null, null],
      crops: [],
      pasted: [],
    });
    expect(text).toContain('1. Comment on http://localhost:3000/a: "bigger"');
    expect(text).toContain("source hint: src/Home.tsx:3 (from data-source)");
    expect(text).toContain("```html");
    expect(text).toContain("2. Marked (pen or arrows) an area on http://localhost:3000/a");
    expect(text).toContain("arrow: `#a` → `#b`");
    expect(text).toContain("say which file you will change before you edit it");
  });
});
