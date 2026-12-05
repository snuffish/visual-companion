import { CAPS, type ClientMsg, type SurfaceCard, type SurfaceLog } from "../../shared/protocol.js";
import { AGENT_STOPPED, replyError, type HubCore } from "../session/hub-core.js";
import type { Client } from "../session/hub-types.js";
import { checkMessages } from "./catalog.js";

/** Limits on surfaces (experimental A2UI pane). */
export const SURFACE_CAPS = {
  /** Surfaces open at once. */
  surfaces: 8,
  /** Messages in one show_surface or update_surface call. */
  messages: 50,
  /** Messages kept per surface; a tab that connects replays them. */
  log: 400,
  /** Characters of one call's messages as JSON. */
  chars: 200_000,
  /** Characters of one action's context as JSON. */
  actionChars: 20_000,
} as const;

const OPS = ["createSurface", "updateComponents", "updateDataModel", "deleteSurface"] as const;
type Op = (typeof OPS)[number];
type Checked = { op: Op; surfaceId: string; msg: Record<string, unknown> };

/** Checks the envelope of each message: a v1.0 message with one operation vc handles and a surface id. */
function envelopes(raw: unknown, allowed: readonly Op[]): Checked[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("messages must be a non-empty array of A2UI v1.0 messages");
  if (raw.length > SURFACE_CAPS.messages) throw new Error(`send at most ${SURFACE_CAPS.messages} messages in one call`);
  const json = JSON.stringify(raw);
  if (json.length > SURFACE_CAPS.chars) throw new Error(`the messages are longer than ${SURFACE_CAPS.chars} characters as JSON`);
  return raw.map((m, i) => {
    if (!m || typeof m !== "object" || Array.isArray(m)) throw new Error(`messages[${i}] is not an object`);
    const msg = m as Record<string, unknown>;
    if (msg.version !== "1.0") throw new Error(`messages[${i}] needs "version": "1.0"`);
    const ops = Object.keys(msg).filter((k) => k !== "version");
    const op = ops[0] as Op | undefined;
    if (ops.length !== 1 || !op || !allowed.includes(op)) throw new Error(`messages[${i}] must hold exactly one of ${allowed.join(", ")}`);
    const body = msg[op] as { surfaceId?: unknown } | undefined;
    const surfaceId = body && typeof body === "object" ? body.surfaceId : undefined;
    if (typeof surfaceId !== "string" || !/^[A-Za-z0-9_.:-]{1,80}$/.test(surfaceId)) throw new Error(`messages[${i}].${op}.surfaceId must be 1 to 80 of A-Z, a-z, 0-9, _ . : -`);
    return { op, surfaceId, msg };
  });
}

/**
 * The surfaces pane (experimental): A2UI surfaces Claude shows with show_surface and changes with
 * update_surface. The server keeps each surface's messages, checks every call against a replay of
 * them under strict validation, and sends the new ones to every tab. A Button's action reaches
 * Claude as a chat message, on the path a screen shown with wait: false answers on.
 */
export class SurfaceController {
  private logs = new Map<string, SurfaceLog>();

  constructor(private hub: HubCore) {}

  /** Every open surface with its messages, oldest first: what a tab that connects replays. */
  all(): SurfaceLog[] {
    return [...this.logs.values()];
  }

  /** A session switch: the surfaces belonged to the last session. */
  clear(): void {
    for (const id of [...this.logs.keys()]) this.drop(id);
  }

  /**
   * show_surface: one createSurface and the messages that fill it. A surface already open under that
   * id is replaced, and the user's input on it is lost.
   */
  show(input: { title?: unknown; messages: unknown }): { status: "shown"; surfaceId: string; note: string } {
    const list = envelopes(input.messages, ["createSurface", "updateComponents", "updateDataModel"]);
    const created = list.filter((c) => c.op === "createSurface");
    if (created.length !== 1 || list[0]!.op !== "createSurface") throw new Error("start with exactly one createSurface; send changes to a shown surface with update_surface");
    const id = created[0]!.surfaceId;
    const other = list.find((c) => c.surfaceId !== id);
    if (other) throw new Error(`every message must be for surface ${id}; ${other.surfaceId} is another`);
    if (!this.logs.has(id) && this.logs.size >= SURFACE_CAPS.surfaces) throw new Error(`${SURFACE_CAPS.surfaces} surfaces are open; delete one with update_surface (deleteSurface) first`);
    const title = typeof input.title === "string" && input.title.trim() ? input.title.trim().slice(0, CAPS.label) : id;
    const messages = list.map((c) => c.msg);
    const problems = checkMessages([], messages);
    if (problems.length) throw new Error(`The renderer would reject this surface; nothing was shown.\n${problems.join("\n")}`);
    const card: SurfaceCard = { id, title, rev: (this.logs.get(id)?.surface.rev ?? 0) + 1 };
    this.logs.set(id, { surface: card, messages });
    this.hub.broadcast({ type: "surface", surface: card, messages, reset: true });
    this.hub.opts.files.appendEvent({ type: "surface-shown", surface: id, messages: messages.length, timestamp: Date.now() });
    return { status: "shown", surfaceId: id, note: "The surface is in the user's pane. Their actions on it reach you later as a chat message." };
  }

  /** update_surface: updateComponents, updateDataModel or deleteSurface for surfaces that are open. */
  update(input: { messages: unknown }): { status: "updated"; surfaces: string[] } {
    const list = envelopes(input.messages, ["updateComponents", "updateDataModel", "deleteSurface"]);
    const ids = [...new Set(list.map((c) => c.surfaceId))];
    const unknown = ids.find((id) => !this.logs.has(id));
    if (unknown) throw new Error(`${unknown} is not an open surface; open: ${[...this.logs.keys()].join(", ") || "none"}. Show it with show_surface first.`);
    for (const id of ids) {
      const own = list.filter((c) => c.surfaceId === id);
      const deleted = own.findIndex((c) => c.op === "deleteSurface");
      if (deleted >= 0 && deleted !== own.length - 1) throw new Error(`deleteSurface must be the last message for ${id}`);
      if (deleted >= 0) continue;
      const log = this.logs.get(id)!;
      const messages = own.map((c) => c.msg);
      if (log.messages.length + messages.length > SURFACE_CAPS.log) throw new Error(`${id} has had ${log.messages.length} messages; show it again with show_surface to start it over`);
      const problems = checkMessages(log.messages, messages);
      if (problems.length) throw new Error(`The renderer would reject the update to ${id}; nothing was changed.\n${problems.join("\n")}`);
    }
    // Every surface's part checked: apply them all.
    for (const id of ids) {
      const own = list.filter((c) => c.surfaceId === id);
      if (own.some((c) => c.op === "deleteSurface")) {
        this.drop(id);
        continue;
      }
      const log = this.logs.get(id)!;
      const messages = own.map((c) => c.msg);
      log.messages.push(...messages);
      log.surface = { ...log.surface, rev: log.surface.rev + 1 };
      this.hub.broadcast({ type: "surface", surface: log.surface, messages, reset: false });
    }
    return { status: "updated", surfaces: ids };
  }

  handle(client: Client, msg: Extract<ClientMsg, { type: "surface-action" | "close-surface" }>): void {
    if (msg.type === "close-surface") return void (typeof msg.id === "string" && this.drop(msg.id));
    try {
      this.action(client, msg.action);
    } catch (e) {
      replyError(client, e);
    }
  }

  /** A Button's action from a tab: checked, then one chat message to Claude. */
  private action(client: Client, raw: unknown): void {
    const agent = this.hub.agent();
    if (!agent) throw new Error("Wait for Claude Code to start, then send.");
    if (agent.isClosed) throw new Error(AGENT_STOPPED);
    const a = raw as { name?: unknown; surfaceId?: unknown; sourceComponentId?: unknown; context?: unknown } | null;
    if (!a || typeof a !== "object") throw new Error("The action is malformed; nothing was sent.");
    const log = typeof a.surfaceId === "string" ? this.logs.get(a.surfaceId) : undefined;
    if (!log) throw new Error("That surface is no longer open; nothing was sent.");
    if (typeof a.name !== "string" || !a.name || a.name.length > CAPS.label) throw new Error("The action has no name; nothing was sent.");
    const source = typeof a.sourceComponentId === "string" ? a.sourceComponentId.slice(0, CAPS.label) : "";
    const context = a.context && typeof a.context === "object" && !Array.isArray(a.context) ? a.context : {};
    const json = JSON.stringify(context, null, 2);
    if (json.length > SURFACE_CAPS.actionChars) throw new Error(`The action's values are longer than ${SURFACE_CAPS.actionChars} characters; nothing was sent.`);
    this.hub.submit(surfaceActionText(log.surface, a.name, source, json));
    this.hub.opts.files.appendEvent({ type: "surface-action", surface: log.surface.id, name: a.name, timestamp: Date.now() });
    client.send({ type: "surface-sent", id: log.surface.id });
  }

  private drop(id: string): boolean {
    if (!this.logs.delete(id)) return false;
    this.hub.broadcast({ type: "surface-closed", id });
    return true;
  }
}

/** The chat message an action becomes: which surface, which action, and the values its context resolved to. */
export function surfaceActionText(surface: SurfaceCard, name: string, source: string, contextJson: string): string {
  const on = source ? ` (component ${source})` : "";
  return [`The user pressed "${name}"${on} on the surface "${surface.title}" (${surface.id}). Its context:`, "```json", contextJson, "```"].join("\n");
}
