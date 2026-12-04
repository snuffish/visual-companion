import { readFileSync, realpathSync, statSync } from "node:fs";
import { request } from "node:http";
import { basename, dirname, resolve, sep } from "node:path";
import { realClock, type Clock } from "./lifecycle.js";
import { listRunning, type RunInfo } from "./running.js";
import { SHOW_IMAGE_EXTS, showImageName, type CliShowBody } from "../screens/cli-show.js";

export type ShowArgs = { file: string; port: number | null; timeoutSec: number | null };

/** Exit codes of `vc show`: sent; superseded, cancelled or timed out (JSON still printed); an error. */
export const SHOW_EXIT = { sent: 0, notSent: 3, error: 1, interrupted: 130 } as const;

export type HttpAnswer = { status: number; text: string };
/** One request to a vc on loopback. No timeout: the user may take as long as they like. */
export type HttpFn = (port: number, opts: { method: "GET" | "POST"; path: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; timeoutMs?: number }) => Promise<HttpAnswer>;

/** `node:http`, not fetch: fetch (undici) gives up on an answer after 300 s. */
export const httpRequest: HttpFn = (port, opts) =>
  new Promise((done, fail) => {
    const req = request({ host: "127.0.0.1", port, method: opts.method, path: opts.path, headers: { Host: `127.0.0.1:${port}`, ...opts.headers }, signal: opts.signal }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => done({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", fail);
    });
    if (opts.timeoutMs) req.setTimeout(opts.timeoutMs, () => req.destroy(new Error("timed out")));
    req.on("error", fail);
    req.end(opts.body);
  });

const IMG_TAG = /<img\b[^>]*>/gi;
const SRC_ATTR = /(\bsrc\s*=\s*)(["'])(.*?)\2/i;
const CSS_URL = /url\(\s*(["']?)([^"')]+?)\1\s*\)/gi;

/**
 * The local images a screen links to (`<img src>` and CSS `url()` with a relative path), read and
 * renamed to the `files/<name>` vc serves them at. Only regular files inside the HTML's own folder
 * are read; other links stay as they are, with a warning.
 */
export function collectImages(html: string, baseDir: string, file: string): { html: string; images: { ext: string; data: string }[]; warnings: string[] } {
  const images: { ext: string; data: string }[] = [];
  const warnings: string[] = [];
  const byPath = new Map<string, string>();
  const warned = new Set<string>();
  const warn = (ref: string, why: string) => {
    if (!warned.has(ref)) warnings.push(`${ref}: ${why}`);
    warned.add(ref);
  };
  let base: string;
  try {
    base = realpathSync(baseDir);
  } catch {
    base = resolve(baseDir);
  }
  const swap = (ref: string): string => {
    const clean = ref.trim();
    if (!clean || clean.startsWith("#")) return ref;
    if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) {
      if (!/^data:/i.test(clean)) warn(clean, "not a local file; the screen cannot load it");
      return ref;
    }
    let rel = clean.replace(/[?#].*$/, "");
    try {
      rel = decodeURIComponent(rel);
    } catch {
      // a stray %: use the path as written
    }
    const ext = (/\.([a-z0-9]+)$/i.exec(rel)?.[1] ?? "").toLowerCase().replace("jpeg", "jpg");
    if (!SHOW_IMAGE_EXTS.includes(ext)) {
      warn(clean, ext === "svg" ? "SVG is not supported (it can carry script); use PNG" : `not an image vc serves (${SHOW_IMAGE_EXTS.join(", ")})`);
      return ref;
    }
    let real: string;
    try {
      real = realpathSync(rel.startsWith("/") ? rel : resolve(baseDir, rel));
      if (!statSync(real).isFile()) throw new Error("not a file");
    } catch {
      warn(clean, "file not found");
      return ref;
    }
    if (!real.startsWith(base + sep)) {
      warn(clean, `outside ${baseDir}; only images next to the screen are sent`);
      return ref;
    }
    let name = byPath.get(real);
    if (!name) {
      name = showImageName(file, images.length + 1, ext);
      images.push({ ext, data: readFileSync(real).toString("base64") });
      byPath.set(real, name);
    }
    return `files/${name}`;
  };
  const out = html
    .replace(IMG_TAG, (tag) => tag.replace(SRC_ATTR, (_m, pre: string, q: string, v: string) => `${pre}${q}${swap(v)}${q}`))
    .replace(CSS_URL, (_m, q: string, v: string) => `url(${q}${swap(v)}${q})`);
  return { html: out, images, warnings };
}

/** The vc to send to: the only one running for this repo, or the one on `port`. */
export function pickTarget(running: RunInfo[], port: number | null): RunInfo {
  if (port !== null) {
    const hit = running.find((r) => r.port === port);
    if (!hit) throw new Error(`No vc for this repository is running on port ${port}.${running.length ? ` Running: ${running.map((r) => r.port).join(", ")}.` : ""}`);
    return hit;
  }
  if (!running.length) throw new Error("No vc is running for this repository. Start vc here first.");
  if (running.length > 1) {
    const list = running.map((r) => `  --port ${r.port}  (${r.cwd})`).join("\n");
    throw new Error(`${running.length} vc apps are running for this repository. Pick one:\n${list}`);
  }
  return running[0]!;
}

export type ShowDeps = {
  /** Artifact root and git common dir of the current folder. */
  root: string;
  repo: string | null;
  list?: (root: string, repo: string | null) => RunInfo[];
  http?: HttpFn;
  clock?: Clock;
  /** Aborted on Ctrl-C. */
  signal?: AbortSignal;
  /** Progress for the user, on stderr. */
  log: (line: string) => void;
};

export type ShowOutcome = { stdout: string; code: number };

const errorOf = (text: string) => {
  try {
    return String((JSON.parse(text) as { error?: unknown }).error ?? text);
  } catch {
    return text;
  }
};

/** `vc show <file>`: one screen to the running vc, blocking until the user sends it. */
export async function runShow(args: ShowArgs, deps: ShowDeps): Promise<ShowOutcome> {
  const http = deps.http ?? httpRequest;
  const clock = deps.clock ?? realClock;
  const fail = (message: string): ShowOutcome => {
    deps.log(`vc: ${message}`);
    return { stdout: "", code: SHOW_EXIT.error };
  };

  let html: string;
  try {
    html = readFileSync(args.file, "utf8");
  } catch (e) {
    return fail(`cannot read ${args.file}: ${(e as Error).message}`);
  }
  const file = basename(args.file);
  const { html: rewritten, images, warnings } = collectImages(html, dirname(resolve(args.file)), file);
  for (const w of warnings) deps.log(`vc: ${w}`);

  let target: RunInfo;
  try {
    target = pickTarget((deps.list ?? listRunning)(deps.root, deps.repo), args.port);
  } catch (e) {
    return fail((e as Error).message);
  }

  // The token goes only to the process that wrote the run file: a pid or port reused since gets nothing.
  try {
    const probe = await http(target.port, { method: "GET", path: "/api/vc", timeoutMs: 3000 });
    const pid = probe.status === 200 ? (JSON.parse(probe.text) as { pid?: unknown }).pid : null;
    if (pid !== target.pid) return fail(`port ${target.port} is no longer that vc (pid ${target.pid}). Start vc again.`);
  } catch {
    return fail(`vc on port ${target.port} is not answering. Start vc again.`);
  }

  const body: CliShowBody = { file, html: rewritten, ...(images.length ? { images } : {}) };
  const ac = new AbortController();
  let why: "timeout" | "interrupt" | null = null;
  const stop = (reason: "timeout" | "interrupt") => {
    why ??= reason;
    ac.abort();
  };
  const onInterrupt = () => stop("interrupt");
  if (deps.signal?.aborted) return { stdout: "", code: SHOW_EXIT.interrupted };
  deps.signal?.addEventListener("abort", onInterrupt, { once: true });
  const timer = args.timeoutSec ? clock.setTimeout(() => stop("timeout"), args.timeoutSec * 1000) : null;
  deps.log(`Waiting for an answer in vc at http://127.0.0.1:${target.port}/ …`);
  try {
    const answer = await http(target.port, {
      method: "POST",
      path: "/api/show",
      headers: { Authorization: `Bearer ${target.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    if (answer.status === 401) return fail("vc refused the token. Start vc again.");
    if (answer.status !== 200) return fail(errorOf(answer.text));
    const out = JSON.parse(answer.text) as { status?: string };
    return { stdout: JSON.stringify(out) + "\n", code: out.status === "sent" ? SHOW_EXIT.sent : SHOW_EXIT.notSent };
  } catch (e) {
    if (why === "interrupt") return { stdout: "", code: SHOW_EXIT.interrupted };
    if (why === "timeout") return { stdout: JSON.stringify({ status: "cancelled", file, reason: "timeout" }) + "\n", code: SHOW_EXIT.notSent };
    return fail(`vc stopped before an answer came (${(e as Error).message}).`);
  } finally {
    if (timer !== null) clock.clearTimeout(timer);
    deps.signal?.removeEventListener("abort", onInterrupt);
  }
}
