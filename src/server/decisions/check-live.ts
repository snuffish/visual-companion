import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join } from "node:path";
import { screenHeaders, plainHeaders } from "../http/auth.js";
import { FILE_CSP, IMAGE_TYPES, safeFile } from "../http/files.js";
import { screenDocument } from "../http/http.js";
import { CompareBrowser, resolveChrome, type ShootFn } from "../screens/browser.js";
import { runCompare } from "../screens/compare.js";
import { checkLocalUrl } from "../../shared/live-route.js";
import { inRecordsDir, RECORDS_DIR, type JsonRecord } from "./records.js";
import type { Finding } from "./check.js";

// `vc check --url`: each active record's committed mockup and its page on the given origin, shot again
// at the recorded widths and themes. The mockup is served the way the app serves a screen (frame CSS
// and runtime around the fragment, behind a secret path), from a loopback listener of its own.

export type LivePair = { width: number; theme: "light" | "dark"; percent: number; approved: number | null; drop: number | null };
export type LiveRecord = {
  id: string;
  url: string | null;
  pairs: LivePair[];
  rows: { id: string; ok: boolean; why: string }[];
  /** Why the record was not shot. */
  skipped?: string;
};

export type LiveDeps = {
  /** vc's `dist/runtime` (frame.css and runtime.js). */
  runtimeDir: string;
  /** Defaults to a headless Chrome from VC_CHROME, CHROME or the usual paths. */
  shoot?: ShootFn;
  env?: NodeJS.ProcessEnv;
};

export class LiveSetupError extends Error {}

/** A loopback listener serving each record's mockup copy at `/cap/<cap>/<id>/` and its files under `files/`. */
export class MockupServer {
  private server: Server;
  private readonly cap = randomBytes(18).toString("base64url");
  private port = 0;

  constructor(
    private root: string,
    private records: Map<string, JsonRecord>,
    private runtime: { css: string; js: string },
  ) {
    this.server = createServer((req, res) => {
      const m = /^\/cap\/([^/]+)\/(\d{4})\/(?:files\/([^/]+))?$/.exec(new URL(req.url ?? "/", "http://x").pathname);
      const send = (status: number, headers: Record<string, string>, body: string | Buffer) => {
        res.writeHead(status, headers);
        res.end(body);
      };
      if (!m || m[1] !== this.cap) return send(404, plainHeaders(), "Not found");
      const rec = this.records.get(m[2]!);
      const rel = rec?.record.mockup.path;
      const htmlPath = rel ? inRecordsDir(this.root, rel) : null;
      if (!htmlPath) return send(404, plainHeaders(), "Not found");
      if (m[3] !== undefined) {
        // Images only, each with a CSP of its own, as the app's screen port serves them (http/files.ts):
        // a committed mockup's files/ cannot hold a page or script that runs.
        const file = safeFile(join(dirname(htmlPath), "files"), m[3]);
        const type = file ? IMAGE_TYPES[extname(file).toLowerCase()] : undefined;
        if (!file || !type) return send(404, plainHeaders(), "Not found");
        const headers: Record<string, string> = { ...plainHeaders(type), "Content-Security-Policy": FILE_CSP };
        delete headers["X-Frame-Options"];
        return send(200, headers, readFileSync(file));
      }
      const nonce = randomBytes(16).toString("base64");
      send(200, screenHeaders(nonce, ["'none'"]), screenDocument(readFileSync(htmlPath, "utf8"), this.runtime.css, this.runtime.js, nonce));
    });
  }

  async listen(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", () => resolve());
    });
    this.port = (this.server.address() as AddressInfo).port;
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get ports(): number[] {
    return [this.port];
  }

  get prefix(): string {
    return `${this.origin}/cap/${this.cap}/`;
  }

  url(id: string): string {
    return `${this.prefix}${id}/`;
  }

  async close(): Promise<void> {
    this.server.closeAllConnections?.();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

/**
 * Live mode. `origin` is the app under test (checked with the loopback-only URL rule); each record's
 * recorded page path goes on it. Drift is an error: a contract row that fails, or a pair whose match is
 * more than `tolerance` points below the approved one.
 */
export async function liveCheck(root: string, records: JsonRecord[], origin: string, tolerance: number, deps: LiveDeps): Promise<{ live: LiveRecord[]; findings: Finding[] }> {
  let base: URL;
  try {
    base = checkLocalUrl(origin);
  } catch (e) {
    throw new LiveSetupError(`--url: ${(e as Error).message}`);
  }
  const css = join(deps.runtimeDir, "frame.css");
  const js = join(deps.runtimeDir, "runtime.js");
  if (!existsSync(css) || !existsSync(js)) throw new LiveSetupError(`--url needs vc's screen runtime in ${deps.runtimeDir}: run npm run build in the visual-companion folder.`);
  const findings: Finding[] = [];
  const live: LiveRecord[] = [];
  const shootable = new Map<string, JsonRecord>();
  for (const f of records) {
    const r = f.record;
    const mockup = r.mockup.path ? inRecordsDir(root, r.mockup.path) : null;
    const skip = !r.mockup.path
      ? `it has no mockup copy (${r.mockup.omitted ?? "left out"})`
      : !mockup
        ? `its mockup path leaves ${RECORDS_DIR}`
        : !existsSync(mockup)
          ? "its mockup copy is missing"
        : !r.compare
          ? "it has no approved compare"
          : r.compare.path === null
            ? "its compare has no page path"
            : null;
    if (skip) {
      live.push({ id: r.id, url: null, pairs: [], rows: [], skipped: skip });
      findings.push({ level: "warning", record: r.id, file: null, message: `Record ${r.id} was not checked live: ${skip}.` });
    } else shootable.set(r.id, f);
  }
  if (!shootable.size) return { live, findings };

  const server = new MockupServer(root, shootable, { css: readFileSync(css, "utf8"), js: readFileSync(js, "utf8") });
  await server.listen();
  let browser: CompareBrowser | null = null;
  let shoot = deps.shoot;
  if (!shoot) {
    const env = deps.env ?? process.env;
    if (!resolveChrome(env)) {
      await server.close();
      throw new LiveSetupError("--url needs Chrome or Chromium: install it, or set VC_CHROME to its executable.");
    }
    browser = new CompareBrowser(
      () => resolveChrome(env),
      () => ({ reservedOrigins: [server.origin], mockupPrefix: server.prefix }),
    );
    shoot = browser.shoot;
  }
  try {
    for (const f of shootable.values()) {
      const r = f.record;
      const c = r.compare!;
      const page = new URL(c.path!, base);
      // The recorded path cannot move the check off the origin it was given.
      if (page.origin !== base.origin) {
        findings.push({ level: "error", record: r.id, file: null, message: `Record ${r.id}: its page path ${c.path} leaves ${base.origin}.` });
        live.push({ id: r.id, url: null, pairs: [], rows: [], skipped: "its page path leaves the origin" });
        continue;
      }
      const widths = c.widths.length ? c.widths : [1280];
      const themes = c.themes.length ? c.themes : ["light" as const];
      let run;
      try {
        run = await runCompare({ shoot, mockupUrl: server.url(r.id), page, widths, themes, rows: r.rows, reservedPorts: () => server.ports });
      } catch (e) {
        const msg = (e as Error).message.split("\n")[0]!;
        if (/Could not start the browser|No Chrome/.test(msg)) throw new LiveSetupError(msg);
        findings.push({ level: "error", record: r.id, file: null, message: `Record ${r.id}: ${page.href} could not be compared: ${msg}` });
        live.push({ id: r.id, url: page.href, pairs: [], rows: [], skipped: msg });
        continue;
      }
      const pairs: LivePair[] = run.pairs.map((p) => {
        const approved = c.pairs.find((a) => a.width === p.width && a.theme === p.theme)?.percent ?? null;
        const drop = approved === null ? null : Math.round((approved - p.diff.percent) * 10) / 10;
        return { width: p.width, theme: p.theme, percent: p.diff.percent, approved, drop };
      });
      for (const p of pairs) {
        if (p.drop !== null && p.drop > tolerance) {
          findings.push({
            level: "error",
            record: r.id,
            file: null,
            message: `Record ${r.id} (${r.topic}): ${page.pathname} at ${p.width} px ${p.theme} matches its mockup ${p.percent}%, ${p.drop} points below the approved ${p.approved}% (tolerance ${tolerance}).`,
          });
        }
      }
      for (const row of run.rows.filter((x) => !x.ok)) {
        findings.push({ level: "error", record: r.id, file: null, message: `Record ${r.id} (${r.topic}): contract row ${row.id} "${row.label}" (${row.selector}) ${row.why}.` });
      }
      live.push({ id: r.id, url: page.href, pairs, rows: run.rows.map((x) => ({ id: x.id, ok: x.ok, why: x.why })) });
    }
  } finally {
    await browser?.close();
    await server.close();
  }
  return { live, findings };
}

export function formatLive(live: LiveRecord[]): string {
  const out: string[] = [];
  for (const l of live) {
    if (l.skipped) {
      out.push(`${l.id}  not shot: ${l.skipped}`);
      continue;
    }
    const pairs = l.pairs.map((p) => `${p.width} px ${p.theme} ${p.percent}%${p.approved !== null ? ` (approved ${p.approved}%)` : ""}`).join(", ");
    const rows = l.rows.length ? `; rows ${l.rows.filter((r) => r.ok).length}/${l.rows.length} ok` : "";
    out.push(`${l.id}  ${l.url}  ${pairs}${rows}`);
  }
  return out.length ? `Live:\n${out.map((l) => `  ${l}`).join("\n")}\n` : "";
}
