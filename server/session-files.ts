import { appendFileSync, chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SCREEN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.html$/;

/**
 * Mockups, `result.json` and `events` under `<artifact-dir>/.visual-companion/<app-session-id>/`.
 * Directory 0700, files 0600; nothing here ever holds the session key.
 */
export class SessionFiles {
  readonly dir: string;
  readonly content: string;

  constructor(root: string, appSessionId: string) {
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
    writeFileSync(this.resultPath, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
    chmodSync(this.resultPath, 0o600);
    // result.json is the latest pick; results.jsonl keeps every one.
    appendFileSync(join(this.dir, "results.jsonl"), JSON.stringify(value) + "\n", { mode: 0o600 });
  }

  appendEvent(value: unknown): void {
    const path = join(this.dir, "events");
    appendFileSync(path, JSON.stringify(value) + "\n", { mode: 0o600 });
  }
}
