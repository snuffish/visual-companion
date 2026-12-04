import { lstatSync, realpathSync } from "node:fs";
import { basename, join, sep } from "node:path";

/**
 * Resolves a requested file name inside `dir`, or null.
 * Ported from server.cjs:253-266 and :369-382: basename only, no dotfiles,
 * no symlinks, no hardlinks, regular files only, realpath inside the dir.
 */
export function safeFile(dir: string, requested: string): string | null {
  let name: string;
  try {
    name = basename(decodeURIComponent(requested));
  } catch {
    return null;
  }
  if (!name || name.startsWith(".") || name !== requested.replace(/^.*\//, "")) return null;
  const file = join(dir, name);
  try {
    const stat = lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) return null;
    const realDir = realpathSync(dir);
    const realFile = realpathSync(file);
    return realFile.startsWith(realDir + sep) ? realFile : null;
  } catch {
    return null;
  }
}

export const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};
