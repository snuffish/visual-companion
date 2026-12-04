import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { missingBuild } from "./args.js";
import { resolveChrome } from "../screens/browser.js";
import { loadToken, STRIPPED_CREDENTIALS } from "./env.js";
import { browserCommand } from "./open.js";

export type CheckStatus = "ok" | "warn" | "fail";
/** One line of `vc doctor`: what was checked, how it went, and what to do about it. */
export type Check = { name: string; status: CheckStatus; detail: string; fix?: string };

/** The oldest Node the Agent SDK supports (its package.json `engines`). */
export const MIN_NODE = [18, 14, 0] as const;

export type DoctorDeps = {
  root: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  nodeVersion: string;
  platform: NodeJS.Platform;
  tokenFile?: string;
  claudePath: string;
  artifactRoot: string;
  /** Runs `<bin> --version`: its first output line, or throws. */
  version?: (bin: string) => Promise<string>;
  /** Binds 127.0.0.1 on a free port and lets go of it. */
  bindLocal?: () => Promise<void>;
};

const older = (v: string, min: readonly number[]) => {
  const parts = v.replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < min.length; i++) {
    const a = parts[i] ?? 0;
    if (a !== min[i]) return a < min[i]!;
  }
  return false;
};

export function runVersion(bin: string, timeoutMs = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, ["--version"], { timeout: timeoutMs, encoding: "utf8" }, (err, out, errOut) => {
      if (err) return reject(err);
      resolve((String(out).trim() || String(errOut).trim()).split("\n")[0] ?? "");
    });
  });
}

export function bindLocalhost(): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => s.close(() => resolve()));
  });
}

const reason = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0]!;

/** Every check `vc doctor` runs, in the order it prints them. None of them sends a prompt or spends tokens. */
export async function runChecks(d: DoctorDeps): Promise<Check[]> {
  const version = d.version ?? runVersion;
  const out: Check[] = [];
  const min = MIN_NODE.join(".");

  out.push(
    older(d.nodeVersion, MIN_NODE)
      ? { name: "Node.js", status: "fail", detail: `${d.nodeVersion} is older than ${min}`, fix: `Install Node ${min} or newer.` }
      : { name: "Node.js", status: "ok", detail: d.nodeVersion },
  );

  const build = missingBuild(d.root);
  out.push(build ? { name: "Build", status: "fail", detail: "dist/web or dist/runtime is missing", fix: `npm --prefix ${d.root} ci && npm --prefix ${d.root} run build` } : { name: "Build", status: "ok", detail: "web app and screen runtime built" });

  try {
    loadToken(d.tokenFile);
    out.push({ name: "Subscription token", status: "ok", detail: d.tokenFile ?? "~/.claude/settings.api-key.json" });
  } catch (e) {
    out.push({ name: "Subscription token", status: "fail", detail: reason(e), fix: "See Install in the README." });
  }

  const others = STRIPPED_CREDENTIALS.filter((k) => d.env[k]);
  if (others.length) {
    out.push({ name: "Other credentials", status: "ok", detail: `${others.join(", ")} set in this shell; vc hides them from Claude Code so your subscription is used` });
  }

  try {
    out.push({ name: "Claude Code", status: "ok", detail: `${await version(d.claudePath)} (${d.claudePath})` });
  } catch (e) {
    out.push({ name: "Claude Code", status: "fail", detail: `${d.claudePath} did not run: ${reason(e)}`, fix: "Install Claude Code, or set VC_CLAUDE to the claude binary." });
  }

  const chrome = resolveChrome(d.env);
  if (!chrome) {
    out.push({ name: "Chrome", status: "warn", detail: "not found: compare_screen and the Diff mode will not work", fix: "Install Chrome or Chromium, or set VC_CHROME to its executable." });
  } else {
    try {
      out.push({ name: "Chrome", status: "ok", detail: `${await version(chrome)} (${chrome})` });
    } catch (e) {
      out.push({ name: "Chrome", status: "warn", detail: `${chrome} did not run: ${reason(e)}`, fix: "Set VC_CHROME to a working Chrome or Chromium." });
    }
  }

  try {
    const probe = join(d.artifactRoot, `.vc-doctor-${process.pid}`);
    mkdirSync(d.artifactRoot, { recursive: true });
    writeFileSync(probe, "");
    rmSync(probe);
    out.push({ name: "Artifact folder", status: "ok", detail: d.artifactRoot });
  } catch (e) {
    out.push({ name: "Artifact folder", status: "fail", detail: `${d.artifactRoot} is not writable: ${reason(e)}`, fix: "Fix its permissions, or set VC_ARTIFACT_DIR to a folder you can write." });
  }

  try {
    await (d.bindLocal ?? bindLocalhost)();
    out.push({ name: "Local port", status: "ok", detail: "can listen on 127.0.0.1" });
  } catch (e) {
    out.push({ name: "Local port", status: "fail", detail: `cannot listen on 127.0.0.1: ${reason(e)}` });
  }

  const opener = browserCommand("http://127.0.0.1/", d.platform, undefined, d.env);
  out.push(
    opener
      ? { name: "Browser", status: "ok", detail: `opens with ${opener.bin}` }
      : { name: "Browser", status: "warn", detail: "no display found to open a browser on", fix: "Run vc --no-open and open the printed URL yourself, or set VC_BROWSER." },
  );
  return out;
}

const MARK: Record<CheckStatus, string> = { ok: "✓", warn: "!", fail: "✗" };

/** The report `vc doctor` prints; exit code 1 when any check failed. */
export function formatChecks(checks: Check[]): { text: string; code: number } {
  const width = Math.max(...checks.map((c) => c.name.length));
  const lines = ["vc doctor", ""];
  for (const c of checks) {
    lines.push(`  ${MARK[c.status]} ${c.name.padEnd(width)}  ${c.detail}`);
    if (c.fix && c.status !== "ok") lines.push(`    ${" ".repeat(width)}  → ${c.fix}`);
  }
  const fails = checks.filter((c) => c.status === "fail").length;
  const warns = checks.filter((c) => c.status === "warn").length;
  lines.push("", fails ? `${fails} problem${fails === 1 ? "" : "s"} to fix before vc can run.` : warns ? "vc can run; the warnings above limit some features." : "All good.");
  return { text: lines.join("\n") + "\n", code: fails ? 1 : 0 };
}
