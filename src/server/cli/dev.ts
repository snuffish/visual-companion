import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";

/** Quiet time after the last write to dist/web or dist/runtime before the open pages reload: a build writes several files. */
export const RELOAD_DEBOUNCE_MS = 250;

/** Calls `fire` once, `ms` after the last of a burst of calls. */
export function debounce(fire: () => void, ms: number): { call: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    call: () => {
      clearTimeout(timer);
      timer = setTimeout(fire, ms);
    },
    cancel: () => clearTimeout(timer),
  };
}

/**
 * The `vite build --watch` runs `vc --dev` starts: the app page, the screen runtime and the live runtime. None empties
 * its output folder mid-rebuild so open tabs never hit a transient 404 while reloading.
 */
export function watchBuilds(): string[][] {
  return [
    ["build", "--watch", "--no-emptyOutDir"],
    ["build", "--watch", "--no-emptyOutDir", "--config", "vite.runtime.config.ts"],
    ["build", "--watch", "--no-emptyOutDir", "--config", "vite.live.config.ts"],
  ];
}

/**
 * Development mode: rebuilds src/web and src/runtime on save and calls `onChange` once each build has landed in
 * dist/web or dist/runtime, so the server can reload the open pages. Server code still needs a vc restart. Returns a stop function.
 */
export function startDevWatch(
  root: string,
  onChange: () => void,
  log: (line: string) => void = (l) => process.stderr.write(l),
  watchDir: typeof watch = watch,
): () => void {
  const vite = join(root, "node_modules", ".bin", "vite");
  const children: ChildProcess[] = [];
  if (existsSync(vite)) {
    for (const args of watchBuilds()) {
      const child = spawn(vite, args, { cwd: root, stdio: ["ignore", "ignore", "pipe"] });
      // Build errors (a syntax error mid-edit) show in vc's terminal; the watch keeps going.
      // The bundle-size warning repeats on every save and buries real errors, so it is left out.
      child.stderr?.on("data", (d: Buffer) => {
        const text = d.toString();
        if (text.includes("Some chunks are larger than") || /^\s*\[plugin builtin:vite-reporter\]\s*$/.test(text)) return;
        log(`vc dev: ${text}`);
      });
      children.push(child);
    }
  } else log(`vc dev: ${vite} is missing (run npm ci); dist/web and dist/runtime are watched, but nothing rebuilds them.\n`);

  const reload = debounce(onChange, RELOAD_DEBOUNCE_MS);
  const watchers: FSWatcher[] = [];
  for (const parts of [["dist", "web"], ["dist", "runtime"]] as const) {
    const dir = join(root, ...parts);
    try {
      watchers.push(watchDir(dir, { recursive: true }, reload.call));
    } catch (e) {
      log(`vc dev: cannot watch ${parts.join("/")}: ${(e as Error).message}\n`);
    }
  }

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    reload.cancel();
    for (const w of watchers) w.close();
    for (const c of children) c.kill();
  };
  process.once("exit", stop);
  return stop;
}
