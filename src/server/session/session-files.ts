import { appendFileSync, chmodSync, existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { nextVersion } from "../../shared/screen-versions.js";
import type { ScreenLogLine } from "../screens/screen-log.js";

const SCREEN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.html$/;
/**
 * Server-written files in `content/`, e.g. `compare-layout-1-1280-light-page.png`, or an image a `vc show`
 * screen links to. No SVG: `content/` is served on the screen origin without a CSP.
 */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,150}\.(png|jpe?g|gif|webp|json)$/;
/** Server-written JSON beside results.jsonl, e.g. `contract-layout.json`. */
const JSON_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,120}\.json$/;

/** Past this size `events` moves to `events.1` (replacing the older one) and a new file starts. */
export const EVENTS_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Mockups, `result.json` and `events` under `<artifact-dir>/.visual-companion/<app-session-id>/`.
 * Directory 0700, files 0600; nothing here ever holds the session key.
 */
export class SessionFiles {
  readonly dir: string;
  /** The artifact root this session's folder lives under. */
  readonly root: string;
  readonly content: string;

  constructor(
    root: string,
    appSessionId: string,
    private eventsMax = EVENTS_MAX_BYTES,
  ) {
    this.root = root;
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
    const path = this.newScreenPath(file);
    writeFileSync(path, html, { mode: 0o600, flag: "wx" });
    return path;
  }

  /** Where a new screen of that name goes; throws when the name is not one or is taken. */
  newScreenPath(file: string): string {
    if (!SCREEN_NAME.test(file)) throw new Error(`file must look like "layout-v2.html" (letters, digits, - and _), got "${file}"`);
    const path = join(this.content, file);
    if (existsSync(path)) {
      const next = nextVersion(file, (name) => existsSync(join(this.content, name)));
      throw new Error(`${file} already exists; screens are never overwritten, use a new name such as ${next}`);
    }
    return path;
  }

  /**
   * Saves a server-made file (a compare screenshot) into `content/`, where a screen reads it as `files/<name>`.
   * Plain names only (no `/`, no `..`), never overwritten, mode 0600.
   */
  writeFile(name: string, data: Buffer): string {
    if (!FILE_NAME.test(name) || name.includes("..")) throw new Error(`not a content file name: ${name}`);
    const path = join(this.content, name);
    writeFileSync(path, data, { mode: 0o600, flag: "wx" });
    return path;
  }

  /** Whether a screen file of that name exists in `content/`. */
  hasScreen(file: string): boolean {
    return SCREEN_NAME.test(file) && existsSync(join(this.content, file));
  }

  /** Writes server-held JSON in the session folder (not `content/`, which screens can read): temp file, rename, 0600. */
  writeJson(name: string, value: unknown): void {
    if (!JSON_NAME.test(name)) throw new Error(`not a session file name: ${name}`);
    const path = join(this.dir, name);
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  }

  /** The Claude Code session the run is in now; stamped on every result and log line. */
  session: string | null = null;
  /** Pick and compare lines from earlier runs of this session's chain, for `decisions.md`. */
  inherited: Record<string, unknown>[] = [];

  private stamp(value: unknown): unknown {
    return this.session && value && typeof value === "object" && !Array.isArray(value) && !("session" in value) ? { ...value, session: this.session } : value;
  }

  writeResult(raw: unknown): void {
    const value = this.stamp(raw);
    // Written beside it, then renamed over it: a crash mid-write never leaves a half file.
    const tmp = `${this.resultPath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.resultPath);
    // result.json is the latest pick; results.jsonl keeps every one.
    appendFileSync(join(this.dir, "results.jsonl"), JSON.stringify(value) + "\n", { mode: 0o600 });
  }

  /**
   * A line in `results.jsonl` that is not a screen's pick: it carries a `type` (e.g. "compare-approved").
   * `result.json` keeps the latest pick only, so these go here alone.
   */
  appendLog(line: { type: string } & Record<string, unknown>): void {
    appendFileSync(join(this.dir, "results.jsonl"), JSON.stringify(this.stamp(line)) + "\n", { mode: 0o600 });
  }

  /** Which screens ran under which Claude Code session, so a later fork can bring them back. */
  appendScreenLog(line: ScreenLogLine): void {
    appendFileSync(join(this.dir, "screens.jsonl"), JSON.stringify(line) + "\n", { mode: 0o600 });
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
