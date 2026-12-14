import { lstatSync, realpathSync } from "node:fs";
import { basename, join, sep } from "node:path";

/**
 * Resolves a requested file name inside `dir`, or null: basename only, no dotfiles,
 * no symlinks, no hardlinks, regular files only, realpath inside the dir.
 * The name is matched as sent, never percent-decoded: every name vc writes or builds
 * (`FILE_NAME` in session-files.ts, Vite's asset names) is plain ASCII with no `%`.
 */
export function safeFile(dir: string, requested: string): string | null {
  const name = basename(requested);
  if (!name || name.startsWith(".") || name !== requested || name.includes("%")) return null;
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

/**
 * What a screen's `files/<name>` may be: images only, as the screen CSP's `img-src` is the only
 * directive that loads from there. Anything else (a saved screen's .html, a .js) is a 404, so a
 * screen cannot open an earlier one as a plain page where its scripts would run.
 */
export const IMAGE_TYPES: Record<string, string> = Object.fromEntries(
  [".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg"].map((ext) => [ext, MIME_TYPES[ext]!]),
);

/** CSP of every `files/` response: an SVG, or any file opened as the top page, runs no script. */
export const FILE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
