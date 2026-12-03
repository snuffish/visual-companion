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
