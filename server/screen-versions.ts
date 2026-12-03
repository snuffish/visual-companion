/** `layout-v3.html` → stem `layout`, version 3; `layout.html` is version 1. */
export function versionOf(file: string): { stem: string; version: number } {
  const m = /^(.*?)(?:-v(\d+))?\.html$/.exec(file);
  if (!m) return { stem: file, version: 1 };
  return { stem: m[1]!, version: m[2] ? Number(m[2]) : 1 };
}

/**
 * The earlier screen `file` is a new version of, among the files shown before it: `replaces` when it
 * names one of them, else the closest lower `-vN` of the same name (`x-v3` → `x-v2` → `x`). Null when neither.
 */
export function earlierVersion(before: string[], file: string, replaces?: string | null): string | null {
  if (replaces && before.includes(replaces) && replaces !== file) return replaces;
  const { stem, version } = versionOf(file);
  let best: { file: string; version: number } | null = null;
  for (const f of before) {
    const v = versionOf(f);
    if (v.stem === stem && v.version < version && (!best || v.version > best.version)) best = { file: f, version: v.version };
  }
  return best?.file ?? null;
}
