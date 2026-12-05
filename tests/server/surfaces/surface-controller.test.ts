import { describe, expect, it } from "vitest";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { AUTO_ALLOWED_TOOLS, SHOW_SURFACE_TOOL, UPDATE_SURFACE_TOOL } from "../../../src/server/agent/permissions.js";
import { showScreenServer } from "../../../src/server/screens/show-screen.js";
import { SURFACE_CAPS } from "../../../src/server/surfaces/surface-controller.js";
import { VC_CATALOG_ID } from "../../../src/shared/surface-catalog.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { tempDir } from "../helpers.js";

function setup() {
  const files = new SessionFiles(tempDir(), "app-session");
  const hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => `http://127.0.0.1:1/cap/x/${id}/` });
  const got: ServerMsg[] = [];
  const client: Client = { send: (m) => got.push(m) };
  hub.connect(client);
  const sends: string[] = [];
  hub.attachAgent({ sessionId: null, isClosed: false, send: (text: string) => sends.push(text), interrupt: async () => {}, close: () => {} } as never);
  return { hub, got, client, sends };
}

const create = (surfaceId = "build") => ({ version: "1.0", createSurface: { surfaceId, catalogId: VC_CATALOG_ID } });
const components = (surfaceId: string, list: unknown[]) => ({ version: "1.0", updateComponents: { surfaceId, components: list } });
const data = (surfaceId: string, path: string, value: unknown) => ({ version: "1.0", updateDataModel: { surfaceId, path, value } });

/** A board: a heading, a ranked list, vc's recommendation and a Send button that carries the order. */
const board = (id = "build") => [
  create(id),
  components(id, [
    { id: "root", component: "Column", children: ["title", "rec", "rank", "send"] },
    { id: "title", component: "Text", text: "## Order the work" },
    { id: "rec", component: "Recommendation", title: "API first", reason: "The UI needs it.", confidence: "medium" },
    { id: "rank", component: "Rank", label: "Order", options: [{ label: "API", value: "api" }, { label: "UI", value: "ui" }], value: { "@path": "/order" } },
    { id: "send", component: "Button", child: "send_label", action: { event: { name: "submit", context: { order: { "@path": "/order" } } } } },
    { id: "send_label", component: "Text", text: "Send" },
  ]),
  data(id, "/", { order: ["api", "ui"] }),
];

describe("SurfaceController: show_surface and update_surface", () => {
  it("shows a checked surface to every tab, with vc's own components, and replays it in the hello", () => {
    const { hub, got, client } = setup();
    expect(hub.surfaces.show({ title: "Build order", messages: board() })).toMatchObject({ status: "shown", surfaceId: "build" });
    const msg = got.find((m) => m.type === "surface") as Extract<ServerMsg, { type: "surface" }>;
    expect(msg).toMatchObject({ surface: { id: "build", title: "Build order", rev: 1 }, reset: true });
    expect(msg.messages).toHaveLength(3);
    hub.connect(client);
    const hello = got.filter((m) => m.type === "hello").at(-1) as Extract<ServerMsg, { type: "hello" }>;
    expect(hello.surfaces?.map((l) => [l.surface.id, l.messages.length])).toEqual([["build", 3]]);
  });

  it("rejects what the renderer would reject, and shows nothing", () => {
    const { hub, got } = setup();
    expect(() => hub.surfaces.show({ title: "x", messages: [create(), components("build", [{ id: "root", component: "Marquee" }])] })).toThrow(/Unknown component type 'Marquee'/);
    expect(() => hub.surfaces.show({ title: "x", messages: [create(), components("build", [{ id: "root", component: "Column", children: ["gone"] }])] })).toThrow(/non-existent component 'gone'/);
    expect(() =>
      hub.surfaces.show({ title: "x", messages: [create(), components("build", [{ id: "root", component: "Recommendation", title: "A", reason: "r", confidence: "sure" }])] }),
    ).toThrow(/confidence/);
    expect(got.some((m) => m.type === "surface")).toBe(false);
  });

  it("checks the envelopes: v1.0, one operation, createSurface first, one surface per show", () => {
    const { hub } = setup();
    expect(() => hub.surfaces.show({ title: "x", messages: [] })).toThrow(/non-empty/);
    expect(() => hub.surfaces.show({ title: "x", messages: [{ version: "0.9", createSurface: { surfaceId: "a" } }] })).toThrow(/"version": "1.0"/);
    expect(() => hub.surfaces.show({ title: "x", messages: [components("a", [])] })).toThrow(/start with exactly one createSurface/);
    expect(() => hub.surfaces.show({ title: "x", messages: [create("a"), data("b", "/", {})] })).toThrow(/b is another/);
    expect(() => hub.surfaces.show({ title: "x", messages: [{ version: "1.0", callRendererFunction: { surfaceId: "a" } }] })).toThrow(/exactly one of/);
    expect(() => hub.surfaces.show({ title: "x", messages: [{ version: "1.0", createSurface: { surfaceId: "a b" } }] })).toThrow(/surfaceId/);
    expect(() => hub.surfaces.show({ title: "x", messages: Array.from({ length: SURFACE_CAPS.messages + 1 }, () => create()) })).toThrow(/at most/);
  });

  it("updates one path in place, checked against what the surface already has", () => {
    const { hub, got } = setup();
    hub.surfaces.show({ title: "Build order", messages: board() });
    expect(hub.surfaces.update({ messages: [data("build", "/order", ["ui", "api"])] })).toEqual({ status: "updated", surfaces: ["build"] });
    const last = got.filter((m) => m.type === "surface").at(-1) as Extract<ServerMsg, { type: "surface" }>;
    expect(last).toMatchObject({ surface: { rev: 2 }, reset: false, messages: [data("build", "/order", ["ui", "api"])] });
    // A child the update leaves dangling is caught against the replayed components.
    expect(() => hub.surfaces.update({ messages: [components("build", [{ id: "root", component: "Column", children: ["title", "nope"] }])] })).toThrow(/would reject the update to build/);
    expect(() => hub.surfaces.update({ messages: [data("other", "/", {})] })).toThrow(/other is not an open surface/);
    expect(hub.surfaces.all()[0]!.messages).toHaveLength(4);
  });

  it("deleteSurface closes it in every tab; show again under the id starts it over", () => {
    const { hub, got } = setup();
    hub.surfaces.show({ title: "A", messages: board() });
    hub.surfaces.show({ title: "A again", messages: board() });
    expect(got.filter((m) => m.type === "surface").at(-1)).toMatchObject({ surface: { title: "A again", rev: 2 }, reset: true });
    expect(() => hub.surfaces.update({ messages: [{ version: "1.0", deleteSurface: { surfaceId: "build" } }, data("build", "/", {})] })).toThrow(/last message/);
    hub.surfaces.update({ messages: [{ version: "1.0", deleteSurface: { surfaceId: "build" } }] });
    expect(got.at(-1)).toEqual({ type: "surface-closed", id: "build" });
    expect(hub.surfaces.all()).toEqual([]);
  });
});

describe("SurfaceController: actions", () => {
  it("a Button's action reaches Claude as one chat message with its resolved context", () => {
    const { hub, client, got, sends } = setup();
    hub.surfaces.show({ title: "Build order", messages: board() });
    hub.handle(client, { type: "surface-action", action: { name: "submit", surfaceId: "build", sourceComponentId: "send", timestamp: "2026-12-05T10:00:00Z", context: { order: ["ui", "api"] } } });
    expect(sends).toHaveLength(1);
    expect(sends[0]).toContain('The user pressed "submit" (component send) on the surface "Build order" (build)');
    expect(sends[0]).toContain('"ui",\n    "api"');
    expect(got.at(-1)).toEqual({ type: "surface-sent", id: "build" });
  });

  it("refuses an action for a surface that is not open, or without a name", () => {
    const { hub, client, got, sends } = setup();
    hub.handle(client, { type: "surface-action", action: { name: "submit", surfaceId: "nope", context: {} } });
    hub.surfaces.show({ title: "B", messages: board() });
    hub.handle(client, { type: "surface-action", action: { surfaceId: "build", context: {} } });
    hub.handle(client, { type: "surface-action", action: { name: "x", surfaceId: "build", context: { big: "y".repeat(SURFACE_CAPS.actionChars) } } });
    expect(sends).toEqual([]);
    expect(got.filter((m) => m.type === "error").map((m) => (m as { message: string }).message)).toEqual([
      "That surface is no longer open; nothing was sent.",
      "The action has no name; nothing was sent.",
      `The action's values are longer than ${SURFACE_CAPS.actionChars} characters; nothing was sent.`,
    ]);
  });

  it("the user's close drops it without telling Claude; a session switch clears them all", () => {
    const { hub, client, sends } = setup();
    hub.surfaces.show({ title: "A", messages: board("a") });
    hub.surfaces.show({ title: "B", messages: board("b") });
    hub.handle(client, { type: "close-surface", id: "a" });
    expect(hub.surfaces.all().map((l) => l.surface.id)).toEqual(["b"]);
    hub.reset({ cwd: "/repo", forkOf: null, sessionId: null });
    expect(hub.surfaces.all()).toEqual([]);
    expect(sends).toEqual([]);
  });

  it("show_surface and update_surface are registered and auto-allowed", () => {
    const { hub } = setup();
    expect(AUTO_ALLOWED_TOOLS.has(SHOW_SURFACE_TOOL) && AUTO_ALLOWED_TOOLS.has(UPDATE_SURFACE_TOOL)).toBe(true);
    const server = showScreenServer(hub.screens, { surfaces: hub.surfaces });
    const tools = (server.instance as unknown as { _registeredTools: Record<string, unknown> })._registeredTools;
    expect(Object.keys(tools)).toEqual(expect.arrayContaining(["show_surface", "update_surface"]));
  });
});
