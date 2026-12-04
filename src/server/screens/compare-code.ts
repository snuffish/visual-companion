import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gitLines, untrackedFiles } from "../util/git.js";
import { escapeHtml } from "../util/escape-html.js";

/** One file changed since the mockup was picked: lines added and removed (null for a binary file). */
export type CodeFile = { path: string; added: number | null; removed: number | null; untracked?: true; diff: string };
/** The code beside the pixels: what changed from the pick's commit to the working tree now. */
export type CodeChange = { base: string; files: CodeFile[]; more: number };

/** Files listed; the rest are counted in `more`. */
export const CODE_MAX_FILES = 40;
/** Characters of one file's diff kept; the rest is cut with a note. */
export const CODE_MAX_DIFF = 20_000;

const SHA = /^[0-9a-f]{40,64}$/;

/** The commit HEAD was at when `screen` was last picked (its newest pick line with a head), or null. */
export function pickHead(lines: Record<string, unknown>[], screen: string): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (!("type" in l) && l.screen === screen && typeof l.head === "string" && SHA.test(l.head)) return l.head;
  }
  return null;
}

const cut = (s: string) => (s.length > CODE_MAX_DIFF ? `${s.slice(0, CODE_MAX_DIFF)}\n… (cut: the diff goes on for ${s.length - CODE_MAX_DIFF} more characters)` : s);

/**
 * `git diff --numstat <base>` against the working tree (what is committed since and what is not), plus
 * files git does not track yet, each with its diff. null when `base` is not a commit of `root`.
 */
export async function codeSince(root: string, base: string): Promise<CodeChange | null> {
  if (!SHA.test(base)) return null;
  const stat = await gitLines(root, ["diff", "--numstat", "--no-renames", "--no-color", base, "--"]);
  if (stat === null) return null;
  const files: CodeFile[] = [];
  for (const line of stat) {
    const [a, r, ...rest] = line.split("\t");
    const path = rest.join("\t");
    if (!path) continue;
    files.push({ path, added: a === "-" ? null : Number(a), removed: r === "-" ? null : Number(r), diff: "" });
  }
  for (const path of await untrackedFiles(root)) {
    let lines: number | null = null;
    try {
      // A symlink is listed but never read: it may point outside the repository.
      const st = lstatSync(join(root, path));
      if (st.isFile() && st.size <= 1_000_000) lines = readFileSync(join(root, path), "utf8").split("\n").length;
    } catch {
      // gone again, or unreadable: listed without a count
    }
    files.push({ path, added: lines, removed: 0, untracked: true, diff: "" });
  }
  files.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
  const shown = files.slice(0, CODE_MAX_FILES);
  for (const f of shown) {
    if (f.untracked) {
      try {
        const st = lstatSync(join(root, f.path));
        f.diff = st.isFile() && st.size <= 1_000_000 ? cut(readFileSync(join(root, f.path), "utf8")) : "";
      } catch {
        f.diff = "";
      }
    } else f.diff = cut(((await gitLines(root, ["diff", "--no-renames", "--no-color", base, "--", f.path])) ?? []).join("\n"));
  }
  return { base, files: shown, more: files.length - shown.length };
}

const count = (f: CodeFile) => (f.untracked ? `new, ${f.added ?? "?"} lines` : f.added === null ? "binary" : `+${f.added} −${f.removed}`);

/**
 * The Code section: the files changed since the pick, each linked to its diff below it (in the compare
 * screen and in the session export alike). `id` keeps the anchors apart when one page has several.
 */
export function renderCode(code: CodeChange, id: string): string {
  const totalAdded = code.files.reduce((n, f) => n + (f.added ?? 0), 0);
  const totalRemoved = code.files.reduce((n, f) => n + (f.untracked ? 0 : (f.removed ?? 0)), 0);
  const head = `<p class="code-sum">Since the pick at <code>${escapeHtml(code.base.slice(0, 12))}</code>: ${code.files.length + code.more} file${code.files.length + code.more === 1 ? "" : "s"}, +${totalAdded} −${totalRemoved}${code.more ? ` (the first ${code.files.length} listed)` : ""}.</p>`;
  if (!code.files.length) return `${head}<p class="code-sum">No code changed since the pick.</p>`;
  const list = code.files
    .map((f, i) => `<tr><td><a href="#${id}-${i + 1}"><code>${escapeHtml(f.path)}</code></a></td><td class="code-n">${escapeHtml(count(f))}</td></tr>`)
    .join("");
  const diffs = code.files
    .map((f, i) => `<details class="code-diff" id="${id}-${i + 1}"><summary><code>${escapeHtml(f.path)}</code> · ${escapeHtml(count(f))}</summary><pre>${escapeHtml(f.diff || "(no text diff)")}</pre></details>`)
    .join("\n");
  return `${head}<table class="code-files">${list}</table>\n${diffs}`;
}

export const CODE_CSS =
  ".code-sum{font-size:13px;color:#3a3a3c;margin:4px 0}.code-files{border-collapse:collapse;font-size:12px;margin:6px 0}.code-files td{padding:2px 10px 2px 0}" +
  ".code-n{color:#6e6e73;font-variant-numeric:tabular-nums}.code-diff{margin:6px 0;font-size:12px}.code-diff pre{max-height:420px;overflow:auto;background:#f5f5f7;border:1px solid #e5e5ea;border-radius:6px;padding:8px;font:11px/1.45 ui-monospace,Menlo,monospace;white-space:pre}";

/** Reads a code file the compare saved (`compare-…-code.json` under `contentDir`), or null. */
export function readCode(contentDir: string, name: unknown): CodeChange | null {
  if (typeof name !== "string" || !/^compare-[\w.-]+-code\.json$/.test(name)) return null;
  try {
    const v = JSON.parse(readFileSync(join(contentDir, name), "utf8")) as CodeChange;
    return typeof v.base === "string" && Array.isArray(v.files) ? v : null;
  } catch {
    return null;
  }
}
