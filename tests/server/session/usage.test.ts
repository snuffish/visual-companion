import { describe, expect, it } from "vitest";
import { rateLimitReading, sumModelUsage } from "../../../src/server/agent/agent.js";
import { Hub } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

describe("usage meter", () => {
  it("sums tokens over every model", () => {
    const m = (i: number) => ({ inputTokens: i, outputTokens: 2 * i, cacheReadInputTokens: 3 * i, cacheCreationInputTokens: 4 * i }) as never;
    expect(sumModelUsage({ a: m(1), b: m(10) })).toEqual({ input: 11, output: 22, cacheRead: 33, cacheWrite: 44 });
    expect(sumModelUsage(undefined)).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  it("reads rate-limit utilization as a fraction or a percentage", () => {
    expect(rateLimitReading({ status: "allowed", rateLimitType: "five_hour", utilization: 0.42, resetsAt: 9 })).toEqual({
      window: "five_hour",
      utilization: 42,
      resetsAt: 9,
      status: "allowed",
    });
    expect(rateLimitReading({ status: "allowed_warning", rateLimitType: "seven_day", utilization: 87 }).utilization).toBe(87);
    expect(rateLimitReading({ status: "allowed" }).utilization).toBeNull();
  });

  it("the hub merges readings, keeps one entry per window, and sends usage in hello", () => {
    const hub = new Hub({ files: new SessionFiles(tempDir(), "s1"), context: { cwd: "/r", forkOf: null, sessionId: null }, screenUrl: (id) => id });
    const got: ServerMsg[] = [];
    hub.connect({ send: (m) => void got.push(m) });
    hub.updateUsage({ fields: { model: "claude-opus-5-5", context: { tokens: 1000, max: 200_000, percent: 1 } } });
    hub.updateUsage({ rateLimit: { window: "five_hour", utilization: 10, resetsAt: null, status: "allowed" } });
    hub.updateUsage({ rateLimit: { window: "five_hour", utilization: 20, resetsAt: null, status: "allowed" } });
    hub.updateUsage({ fields: { costUsd: 0.5, turns: 1 } });
    const last = got.at(-1) as Extract<ServerMsg, { type: "usage" }>;
    expect(last.usage).toMatchObject({ model: "claude-opus-5-5", costUsd: 0.5, turns: 1, context: { percent: 1 } });
    expect(last.usage.rateLimits).toEqual([{ window: "five_hour", utilization: 20, resetsAt: null, status: "allowed" }]);

    const later: ServerMsg[] = [];
    hub.connect({ send: (m) => void later.push(m) });
    expect((later[0] as Extract<ServerMsg, { type: "hello" }>).usage.costUsd).toBe(0.5);
  });
});
