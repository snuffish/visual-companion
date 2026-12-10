import { execFile } from "node:child_process";
import { release } from "node:os";

/**
 * Browser launcher per platform (server.cjs:239-251). The URL is one argv element passed
 * through execFile, never a shell, so nothing in it can run as a command (server.cjs:504-522).
 * VC_BROWSER names a browser binary to use instead, e.g. `brave`.
 */
export function browserCommand(
  url: string,
  platform: NodeJS.Platform = process.platform,
  osRelease = release(),
  env: NodeJS.ProcessEnv = process.env,
): { bin: string; args: string[] } | null {
  if (env.VC_BROWSER) return { bin: env.VC_BROWSER, args: [url] };
  if (platform === "darwin") return { bin: "open", args: [url] };
  if (platform === "win32" || (platform === "linux" && /microsoft/i.test(osRelease))) {
    return { bin: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url] };
  }
  if (env.DISPLAY || env.WAYLAND_DISPLAY) return { bin: "xdg-open", args: [url] };
  return null;
}

/**
 * Who opens a `claude://` link: the OS's URL handler, never VC_BROWSER (a browser binary would only
 * ask to hand the link on). The Claude desktop app registers the scheme on install.
 */
export function appLinkCommand(url: string, platform: NodeJS.Platform = process.platform, osRelease = release(), env: NodeJS.ProcessEnv = process.env): { bin: string; args: string[] } | null {
  return browserCommand(url, platform, osRelease, { ...env, VC_BROWSER: undefined });
}

/** How long Claude Code gets to exit after close(): the app refuses a session another process still writes. */
export const APP_OPEN_DELAY_MS = 800;

/**
 * Opens a `claude://resume` link in the Claude desktop app and resolves whether the OS handler took it
 * (exit 0 within 10 s). Waits `delayMs` first so the closed Claude Code process has exited.
 */
export async function openAppLink(url: string, delayMs = APP_OPEN_DELAY_MS): Promise<boolean> {
  const cmd = appLinkCommand(url);
  if (!cmd) return false;
  await new Promise((r) => setTimeout(r, delayMs));
  return await new Promise<boolean>((resolve) => {
    try {
      execFile(cmd.bin, cmd.args, { timeout: 10_000 }, (err) => resolve(!err));
    } catch {
      resolve(false);
    }
  });
}

export function openBrowser(url: string): boolean {
  const cmd = browserCommand(url);
  if (!cmd) return false;
  try {
    execFile(cmd.bin, cmd.args, () => {}).unref();
    return true;
  } catch {
    return false;
  }
}
