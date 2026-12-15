// Klådler: a desktop window around the vc server. Spike: it starts `bin/vc --no-open` in a folder,
// shows the loopback URL it prints, and stops the server when the window closes.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, session, shell } from "electron";

const NAME = "Klådler";
/** The repo root, from dist/desktop/main.js. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const VC = resolve(ROOT, "bin", "vc");
/** vc prints this once its server listens (src/server/cli/main.ts). */
const READY = /^Visual Companion: (http:\/\/127\.0\.0\.1:\d+\/)\s*$/m;
const START_TIMEOUT_MS = 60_000;
const KILL_AFTER_MS = 3_000;
/** What the app page may ask for: alerts (useAlerts.ts) and the Copy buttons. Screens get nothing. */
const ALLOWED_PERMISSIONS = new Set(["notifications", "clipboard-sanitized-write"]);

app.setName(NAME);

let child: ChildProcess | null = null;
let appOrigin: string | null = null;
let quitting = false;

/** The folder vc runs in: the first argument that is not a flag, else a folder picker. */
async function pickFolder(): Promise<string | null> {
  const arg = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith("-"));
  if (arg) {
    // `npm run desktop` runs in the package folder; INIT_CWD is where the user typed it.
    const dir = resolve(process.env.INIT_CWD ?? process.cwd(), arg);
    if (existsSync(dir) && statSync(dir).isDirectory()) return dir;
    dialog.showErrorBox(NAME, `Not a folder: ${dir}`);
    return null;
  }
  const r = await dialog.showOpenDialog({ title: `${NAME}: open a project folder`, properties: ["openDirectory"] });
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

/** vc's flags after the folder, passed through (`npm run desktop -- <folder> --continue`). */
function vcArgs(): string[] {
  const rest = process.argv.slice(app.isPackaged ? 1 : 2);
  const i = rest.findIndex((a) => !a.startsWith("-"));
  return i < 0 ? [] : rest.slice(i + 1);
}

/**
 * Starts vc on system Node (the Agent SDK's Node minimum, not Electron's) and resolves its URL.
 * Rejects with the tail of stderr when vc exits or stays silent first.
 */
function startVc(cwd: string): Promise<string> {
  const node = process.env.KLADLER_NODE ?? "node";
  const proc = spawn(node, [VC, "--no-open", ...vcArgs()], { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  child = proc;
  let out = "";
  let err = "";
  return new Promise((done, fail) => {
    let settled = false;
    const settle = (f: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      f();
    };
    const timer = setTimeout(() => settle(() => fail(new Error(`vc printed no URL within ${START_TIMEOUT_MS / 1000} s.\n\n${err.slice(-2000)}`))), START_TIMEOUT_MS);
    proc.stdout!.on("data", (b: Buffer) => {
      process.stdout.write(b);
      if (settled) return;
      out += b.toString("utf8");
      const m = READY.exec(out);
      if (m) settle(() => done(m[1]!));
    });
    proc.stderr!.on("data", (b: Buffer) => {
      process.stderr.write(b);
      err = (err + b.toString("utf8")).slice(-8000);
    });
    proc.once("error", (e) => settle(() => fail(new Error(`Could not start ${node}: ${e.message}`))));
    proc.once("exit", (code, signal) => {
      child = null;
      // Before the URL, the caller reports the failure; after it, the window loses its server.
      const wasReady = settled;
      settle(() => fail(new Error(`vc exited (${signal ?? `code ${code}`}) before it was ready.\n\n${err.slice(-2000) || "(no output on stderr)"}`)));
      if (wasReady && !quitting) {
        dialog.showErrorBox(NAME, `The vc server stopped (${signal ?? `code ${code}`}).\n\n${err.slice(-2000)}`);
        app.quit();
      }
    });
  });
}

/** SIGTERM lets vc's stop handlers end the SDK child (lifecycle.ts); SIGKILL if it hangs. */
function stopVc(): Promise<void> {
  const proc = child;
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const kill = setTimeout(() => proc.kill("SIGKILL"), KILL_AFTER_MS);
    proc.once("exit", () => {
      clearTimeout(kill);
      done();
    });
    proc.kill("SIGTERM");
  });
}

function isHttp(url: string): boolean {
  return url.startsWith("http://") || url.startsWith("https://");
}

function openWindow(url: string): BrowserWindow {
  const origin = new URL(url).origin;
  appOrigin = origin;
  const win = new BrowserWindow({
    title: NAME,
    width: 1400,
    height: 900,
    minWidth: 480,
    minHeight: 400,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  // Every new window (target=_blank links, window.open) goes to the system browser; none open here.
  win.webContents.setWindowOpenHandler(({ url: to }) => {
    if (isHttp(to)) void shell.openExternal(to);
    return { action: "deny" };
  });
  // The window stays on the app's origin; a link away from it opens in the system browser.
  win.webContents.on("will-navigate", (e, to) => {
    if (originOf(to) === origin) return;
    e.preventDefault();
    if (isHttp(to)) void shell.openExternal(to);
  });
  // The page counts pending events as "(n) " in its title (attention.ts): keep that count on our name,
  // badge the Dock with it, and bounce the Dock once when it grows. Neither needs notification permission.
  let pending = 0;
  win.on("page-title-updated", (e, title) => {
    e.preventDefault();
    const n = Number(/^\((\d+)\) /.exec(title)?.[1] ?? 0);
    win.setTitle(n ? `(${n}) ${NAME}` : NAME);
    app.dock?.setBadge(n ? String(n) : "");
    if (n > pending) app.dock?.bounce("informational");
    pending = n;
  });
  win.once("ready-to-show", () => win.show());
  void win.loadURL(url);
  return win;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function guardPermissions(): void {
  const allowed = (permission: string, url: string) => appOrigin !== null && originOf(url) === appOrigin && ALLOWED_PERMISSIONS.has(permission);
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => callback(allowed(permission, details.requestingUrl ?? wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => allowed(permission, origin));
}

app.on("before-quit", (e) => {
  if (quitting || !child) return;
  e.preventDefault();
  quitting = true;
  void stopVc().then(() => app.quit());
});

// One window is the whole app: closing it stops vc and quits, on macOS too.
app.on("window-all-closed", () => app.quit());

app.whenReady().then(async () => {
  guardPermissions();
  const dir = await pickFolder();
  if (!dir) return app.quit();
  try {
    const url = await startVc(dir);
    openWindow(url);
  } catch (e) {
    if (!quitting) dialog.showErrorBox(`${NAME} could not start vc`, (e as Error).message);
    quitting = true;
    await stopVc();
    app.quit();
  }
});
