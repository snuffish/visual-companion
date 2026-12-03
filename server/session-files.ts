import { appendFileSync, chmodSync, existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SCREEN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.html$/;

/** Past this size `events` moves to `events.1` (replacing the older one) and a new file starts. */
export const EVENTS_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Mockups, `result.json` and `events` under `<artifact-dir>/.visual-companion/<app-session-id>/`.
 * Directory 0700, files 0600; nothing here ever holds the session key.
 */
export class SessionFiles {
  readonly dir: string;
  readonly content: string;

  constructor(
    root: string,
    appSessionId: string,
    private eventsMax = EVENTS_MAX_BYTES,
  ) {
    this.dir = join(root, ".visual-companion", appSessionId);
    this.content = join(this.dir, "content");
    mkdirSync(this.content, { recursive: true, mode: 0o700 });
    chmodSync(this.dir, 0o700);
    chmodSync(this.content, 0o700);
  }

  get resultPath(): string {
    return join(this.dir, "result.json");
  }

  /** Saves a mockup. Names are never reused, so every version of a screen stays on disk. */
  writeScreen(file: string, html: string): string {
    if (!SCREEN_NAME.test(file)) throw new Error(`file must look like "layout-v2.html" (letters, digits, - and _), got "${file}"`);
    const path = join(this.content, file);
    if (existsSync(path)) throw new Error(`${file} already exists; screens are never overwritten, use a new name such as ${file.replace(/\.html$/, "-v2.html")}`);
    writeFileSync(path, html, { mode: 0o600, flag: "wx" });
    return path;
  }

  writeResult(value: unknown): void {
    // Written beside it, then renamed over it: a crash mid-write never leaves a half file.
    const tmp = `${this.resultPath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.resultPath);
    // result.json is the latest pick; results.jsonl keeps every one.
    appendFileSync(join(this.dir, "results.jsonl"), JSON.stringify(value) + "\n", { mode: 0o600 });
  }

  appendEvent(value: unknown): void {
    const path = join(this.dir, "events");
    let size = 0;
    try {
      size = statSync(path).size;
    } catch {
      // no file yet
    }
    if (size >= this.eventsMax) renameSync(path, `${path}.1`);
    appendFileSync(path, JSON.stringify(value) + "\n", { mode: 0o600 });
  }
}
