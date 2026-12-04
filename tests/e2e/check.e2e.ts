import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DecisionRecord } from "../../src/server/decisions/records.js";
import { tempDir } from "../server/helpers.js";
import { canRun, ROOT } from "./harness.js";

// `vc check --url` run as the real CLI, with a real Chrome, against a fixture app on localhost.

const MOCKUP = `<style>.wf-bar{display:flex;gap:12px;padding:16px;background:#1d1d1f;color:#fff;font:16px system-ui}.wf-bar button{background:#1d1d1f;color:#fff;border:1px solid #fff;padding:6px 12px}</style>
<div class="wf-bar"><b>Settings</b><button id="save">Save</button></div><p style="padding:16px;font:14px system-ui">Profile and notifications.</p>`;

/** The fixture app's page: the same bar; `drift` renames the button and adds a large banner the mockup does not have. */
const page = (drift: boolean) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}</style></head><body>${
    drift ? MOCKUP.replace(">Save<", ">Store<") + '<div style="height:500px;background:#c0392b"></div>' : MOCKUP
  }</body></html>`;

let app: Server | null = null;
let drift = false;
afterEach(async () => {
  await new Promise<void>((r) => (app ? app.close(() => r()) : r()));
  app = null;
});

async function fixtureApp(): Promise<number> {
  app = createServer((req, res) => {
    if (req.url === "/settings") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(page(drift));
    } else {
      res.writeHead(404);
      res.end("no");
    }
  });
  await new Promise<void>((r) => app!.listen(0, "127.0.0.1", () => r()));
  return (app.address() as AddressInfo).port;
}

function repoWithRecord(approved: number): string {
  const root = tempDir("vc-check-e2e-");
  execFileSync("git", ["-C", root, "init", "-q"]);
  const dir = join(root, "docs", "decisions");
  mkdirSync(join(dir, "0001-settings"), { recursive: true });
  writeFileSync(join(dir, "0001-settings", "mockup.html"), MOCKUP);
  const record: DecisionRecord = {
    schema: 1,
    id: "0001",
    topic: "settings",
    status: "active",
    date: "2026-12-04",
    session: null,
    mockup: { screen: "settings.html", contractVersion: 1, path: "0001-settings/mockup.html" },
    pick: null,
    rows: [{ id: "save", region: "Bar", label: "Save", look: "dark, outline", content: "", lines: 1, replaces: "", selector: "#save" }],
    compare: { path: "/settings", widths: [800], themes: ["light"], pairs: [{ width: 800, theme: "light", percent: approved }], screen: "compare-settings-1.html" },
    code: { agreedHead: null, approvedHead: null, files: ["src/settings.tsx"] },
  };
  writeFileSync(join(dir, "0001-settings.json"), JSON.stringify(record, null, 2));
  writeFileSync(join(dir, "0001-settings.md"), "# 0001. settings\n\n- **Status:** Approved\n");
  return root;
}

function vc(cwd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [join(ROOT, "bin", "vc"), ...args], { cwd, env: { ...process.env, GITHUB_ACTIONS: "" } }, (err, stdout, stderr) => {
      resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stdout, stderr });
    });
  });
}

describe.skipIf(!canRun)("end to end: vc check --url against a fixture app", () => {
  it("passes while the page matches, and reports drift when a row fails and the match drops", async () => {
    const port = await fixtureApp();
    // First run: learn the match the page has now, then record it as the approved one.
    const probe = await vc(repoWithRecord(0), ["check", "--url", `http://localhost:${port}`, "--json"]);
    expect(probe.code).toBe(0);
    const measured = JSON.parse(probe.stdout).live[0].pairs[0].percent as number;
    expect(measured).toBeGreaterThan(80);

    const repo = repoWithRecord(measured);
    const ok = await vc(repo, ["check", "--url", `http://localhost:${port}`]);
    expect(ok.stdout).toContain("1 active");
    expect(ok.stdout).toMatch(/0001 {2}http:\/\/localhost:\d+\/settings {2}800 px light [\d.]+% \(approved [\d.]+%\); rows 1\/1 ok/);
    expect(ok.code).toBe(0);

    drift = true;
    try {
      const bad = await vc(repo, ["check", "--url", `http://127.0.0.1:${port}`, "--json"]);
      expect(bad.code).toBe(1);
      const report = JSON.parse(bad.stdout);
      const msgs = report.findings.map((f: { message: string }) => f.message).join("\n");
      expect(msgs).toContain('contract row save "Save" (#save) text is "Store"');
      expect(msgs).toMatch(/points below the approved/);
      expect(report.live[0].rows).toEqual([{ id: "save", ok: false, why: 'text is "Store"' }]);
      // A looser tolerance forgives the pixels, not the row.
      const loose = await vc(repo, ["check", "--url", `http://127.0.0.1:${port}`, "--tolerance", "100", "--json"]);
      expect(JSON.parse(loose.stdout).findings.map((f: { message: string }) => f.message).join("\n")).not.toMatch(/points below/);
      expect(loose.code).toBe(1);
    } finally {
      drift = false;
    }
    expect(readFileSync(join(repo, "docs", "decisions", "0001-settings.json"), "utf8")).toContain('"status": "active"');
  });

  it("keeps the loopback-only rule and reports setup errors with exit 2", async () => {
    const repo = repoWithRecord(90);
    const off = await vc(repo, ["check", "--url", "http://example.com"]);
    expect(off.code).toBe(2);
    expect(off.stdout).toContain("--url: url must be on this machine");
    const user = await vc(repo, ["check", "--url", "http://u:p@localhost:1"]);
    expect(user.code).toBe(2);
    // Nothing listening: the record is drift, not a setup error.
    const down = await vc(repo, ["check", "--url", "http://localhost:9", "--json"]);
    expect(down.code).toBe(1);
    expect(JSON.parse(down.stdout).findings[0].message).toContain("could not be compared");
  });
});
