import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";

/** Quiet time after the last write to web/dist before the open pages reload: a build writes several files. */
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
 * The two `vite build --watch` runs `vc --dev` starts: the app page and the screen runtime. Neither empties
 * its output folder, since the app's (web/dist) holds the runtime's (web/dist/runtime).
 */
export function watchBuilds(): string[][] {
  return [
    ["build", "--watch", "--no-emptyOutDir"],
    ["build", "--watch", "--no-emptyOutDir", "--config", "vite.runtime.config.ts"],
  ];
}

/**
 * Development mode: rebuilds web/src on save and calls `onChange` once each build has landed in web/dist,
 * so the server can reload the open pages. Server code still needs a vc restart. Returns a stop function.
 */
export function startDevWatch(root: string, onChange: () => void, log: (line: string) => void = (l) => process.stderr.write(l)): () => void {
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
  } else log(`vc dev: ${vite} is missing (run npm ci); web/dist is watched, but nothing rebuilds it.\n`);

  const reload = debounce(onChange, RELOAD_DEBOUNCE_MS);
  let watcher: FSWatcher | null = null;
  try {
    watcher = watch(join(root, "web", "dist"), { recursive: true }, reload.call);
  } catch (e) {
    log(`vc dev: cannot watch web/dist: ${(e as Error).message}\n`);
  }

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    reload.cancel();
    watcher?.close();
    for (const c of children) c.kill();
  };
  process.once("exit", stop);
  return stop;
}
