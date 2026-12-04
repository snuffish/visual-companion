import type { FSWatcher } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RELOAD_DEBOUNCE_MS, debounce, startDevWatch, watchBuilds } from "../../../src/server/cli/dev.js";
import { tempDir } from "../helpers.js";

describe("server/dev.ts", () => {
  it("dev watch: a burst of writes reloads once; neither build empties web/dist", () => {
    vi.useFakeTimers();
    try {
      const fire = vi.fn();
      const d = debounce(fire, RELOAD_DEBOUNCE_MS);
      d.call();
      d.call();
      vi.advanceTimersByTime(RELOAD_DEBOUNCE_MS - 1);
      d.call();
      vi.advanceTimersByTime(RELOAD_DEBOUNCE_MS);
      expect(fire).toHaveBeenCalledTimes(1);
      d.call();
      d.cancel();
      vi.advanceTimersByTime(RELOAD_DEBOUNCE_MS);
      expect(fire).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
    for (const args of watchBuilds()) {
      expect(args).toContain("--watch");
      expect(args).toContain("--no-emptyOutDir");
    }
  });

  it("watches both dist/web and dist/runtime independently and closes both watchers on stop", () => {
    vi.useFakeTimers();
    try {
      const root = tempDir();
      const watched: { dir: string; listener: () => void; close: ReturnType<typeof vi.fn> }[] = [];
      const fakeWatch = ((dir: string, _opts: unknown, listener: () => void) => {
        const close = vi.fn();
        watched.push({ dir: String(dir), listener, close });
        return { close } as unknown as FSWatcher;
      }) as typeof import("node:fs").watch;
      const onChange = vi.fn();
      const logs: string[] = [];
      const stop = startDevWatch(root, onChange, (l) => logs.push(l), fakeWatch);

      expect(watched.map((w) => w.dir)).toEqual([join(root, "dist", "web"), join(root, "dist", "runtime")]);

      watched[0]!.listener();
      vi.advanceTimersByTime(RELOAD_DEBOUNCE_MS);
      expect(onChange).toHaveBeenCalledTimes(1);

      watched[1]!.listener();
      vi.advanceTimersByTime(RELOAD_DEBOUNCE_MS);
      expect(onChange).toHaveBeenCalledTimes(2);

      stop();
      expect(watched[0]!.close).toHaveBeenCalledOnce();
      expect(watched[1]!.close).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
