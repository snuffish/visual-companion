import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, relative, resolve, sep } from "node:path";
import type { Contract } from "./contract.js";
import type { PickLine } from "./decisions.js";
import { renderContentHtml } from "../../shared/markdown/content.js";
import { htmlParts, recommendationNote } from "../../shared/result-fields.js";
import { CODE_CSS, readCode, renderCode } from "../screens/compare-code.js";
import { escapeHtml } from "../util/escape-html.js";

type LogLine = Record<string, unknown>;

export type ExportInput = {
  /** The session folder, shown in the title. */
  cwd: string;
  session: string | null;
  date: Date;
  /** Every screen shown, oldest first, with the HTML Claude wrote; `dir` holds its `files/` (default `contentDir`). */
  screens: { file: string; html: string; dir?: string; combinedOf?: string }[];
  /** results.jsonl lines: this run's and those of the runs this session continues. */
  lines: LogLine[];
  contracts: Contract[];
  /** The screen frame's CSS, so each screen looks as it did in the pane. */
  frameCss: string;
  /** Where `files/<name>` images of this run's screens live; they are inlined. */
  contentDir: string;
  /** The app-session folder: drawing crops under its `drawings/`, and under the `drawings/` of the session folders beside it (runs this one continues), are inlined. */
  sessionDir: string;
  /** The notes vc skills saved (`save_skill_record`), latest per skill and slug, oldest first. */
  skillRecords?: { skill: string; slug: string; path: string; timestamp: number; markdown: string }[];
};

/** Largest image inlined into the export; larger ones are left as a broken link. */
const MAX_INLINE = 2 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };

const esc = escapeHtml;

/** A file as a data: URL, if it is an image inside `dir` and small enough. */
export function inlineImage(dir: string, path: string): string | null {
  const full = resolve(dir, path);
  const type = IMAGE_TYPES[extname(full).toLowerCase()];
  if (!type || !(full === resolve(dir) || full.startsWith(resolve(dir) + sep)) || !existsSync(full)) return null;
  if (statSync(full).size > MAX_INLINE) return null;
  return `data:${type};base64,${readFileSync(full).toString("base64")}`;
}

/**
 * A drawing crop as a data: URL. Crops are saved as `<session folder>/drawings/<file>`; a session that
 * continues another keeps the earlier one's lines, whose crops are in that folder, beside this one under
 * the same artifact root. So any session folder's `drawings/` there is read, and nothing else.
 */
export function inlineCrop(sessionDir: string, path: string): string | null {
  const root = dirname(resolve(sessionDir));
  const parts = relative(root, resolve(root, path)).split(sep);
  if (parts.length !== 3 || parts[0] === ".." || parts[0] === "" || parts[1] !== "drawings") return null;
  return inlineImage(root, path);
}

/** Adds `cls` to every start tag that carries `attr="value"`, so the static copy shows what was picked. */
export function markTags(html: string, attr: string, values: string[], cls: string): string {
  if (!values.length) return html;
  const want = new Set(values);
  return html.replace(new RegExp(`<([a-zA-Z][\\w-]*)([^>]*\\s${attr}="([^"]*)"[^>]*)>`, "g"), (tag, name: string, rest: string, value: string) => {
    if (!want.has(value)) return tag;
    if (/\sclass="/.test(rest)) return `<${name}${rest.replace(/\sclass="([^"]*)"/, (_m, c: string) => ` class="${c} ${cls}"`)}>`;
    return `<${name} class="${cls}"${rest}>`;
  });
}

/** The screen as a static document: frame CSS, picks marked, images inlined, no scripts, no network. */
function staticScreen(html: string, filesDir: string, pick: PickLine | null, input: ExportInput): string {
  let body = markTags(html, "data-choice", pick?.choices ?? [], "selected");
  body = body.replace(/(<img\b[^>]*\ssrc=")files\/([^"]+)"/g, (m, head: string, name: string) => {
    const data = inlineImage(filesDir, name);
    return data ? `${head}${data}"` : m;
  });
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">`;
  const style = `<style>${input.frameCss}</style>`;
  if (/^\s*(<!doctype|<html)/i.test(body)) return /<head>/i.test(body) ? body.replace(/<head>/i, `<head>${csp}${style}`) : csp + style + body;
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${csp}${style}</head><body><main id="vc-screen">${body}</main></body></html>`;
}

const named = (v: string, labels?: Record<string, string>) => (labels?.[v] && labels[v] !== v ? `${esc(labels[v]!)} <code>${esc(v)}</code>` : `<code>${esc(v)}</code>`);

/** What the user sent on one screen, as HTML. */
function answer(p: PickLine & LogLine, sessionDir: string): string {
  const out: string[] = [];
  const choices = p.choices ?? [];
  out.push(`<li><b>Picked:</b> ${choices.length ? choices.map((c) => named(c, p.labels)).join(", ") : "no option"}</li>`);
  if (p.recommended?.length) out.push(`<li><b>Recommended:</b> ${p.recommended.map((c) => named(c, p.labels)).join(", ")} (${recommendationNote(p.followedRecommendation, p.confidence, "<b>overridden</b>")})</li>`);
  const extra = htmlParts(p, { esc, named: (v) => named(v, p.labels), image: (path) => inlineCrop(sessionDir, path) });
  out.push(...extra.items);
  if (p.head) out.push(`<li><b>Code at:</b> <code>${esc(p.head.slice(0, 12))}</code></li>`);
  const parts = [`<ul>${out.join("")}</ul>`];
  const message = (p.message ?? "").trim();
  if (message) parts.push(`<blockquote>${esc(message).replace(/\n/g, "<br>")}</blockquote>`);
  parts.push(...extra.blocks);
  const comments = Array.isArray(p.comments) ? (p.comments as { selector: string; note: string; choice?: string; part?: string }[]) : [];
  if (comments.length) {
    parts.push(
      `<p class="h">Comments</p><ol>${comments
        .map((c) => `<li>${esc(c.note || "(no note)")} <span class="muted">on <code>${esc(c.selector)}</code>${c.choice ? ` in option <code>${esc(c.choice)}</code>` : ""}${c.part ? `, ${esc(c.part)}` : ""}</span></li>`)
        .join("")}</ol>`,
    );
  }
  parts.push(...extra.tails);
  return parts.join("\n");
}

/**
 * A skill's record, its Markdown rendered with the record profile: raw HTML in it stays escaped text
 * and executable URLs are dropped. Images from the network still do not load (the export's CSP).
 */
function skillRecordHtml(r: NonNullable<ExportInput["skillRecords"]>[number]): string {
  const file = r.path.split(/[\\/]/).pop() ?? r.path;
  return `<section class="record"><h3>Skill record: ${esc(file)}</h3><p class="muted">/vc:${esc(r.skill)}, <code>${esc(r.slug)}</code>, saved ${esc(new Date(r.timestamp).toISOString())}</p><div class="md">${renderContentHtml(r.markdown, "record")}</div></section>`;
}

function contractHtml(c: Contract): string {
  const rows = c.rows
    .map((r) => `<tr><td>${esc(r.region)}</td><td>${esc(r.label)}</td><td>${esc(r.look)}</td><td>${esc(r.content)}</td><td>${r.lines}</td><td>${esc(r.replaces)}</td><td>${r.agreed ? "✓" : esc(r.note || "✗")}</td></tr>`)
    .join("");
  return `<section class="contract"><h3>Build contract: ${esc(c.screen)} <span class="state">${esc(c.state)}</span></h3>${
    c.recorded ? `<p class="muted">Decision record: <code>${esc(c.recorded)}</code></p>` : ""
  }<table><thead><tr><th>Region</th><th>Label</th><th>Look</th><th>Content</th><th>Lines</th><th>Replaces</th><th>Agreed</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

/** The approved build's Code section (compare_screen saved it as `compare-…-code.json`), each file linked to its diff. */
function buildCode(build: LogLine, contentDir: string, id: string): string {
  const ref = build.code as { file?: unknown } | undefined;
  const code = readCode(contentDir, ref?.file);
  return code ? `<div class="code"><p class="h">Code</p>${renderCode(code, id)}</div>` : "";
}

/**
 * One self-contained HTML file of a session: every screen as it was shown (picks marked, no scripts),
 * what the user sent on it, the build contracts and when builds were approved. Opens in any browser,
 * offline; nothing in it runs.
 */
export function renderExport(input: ExportInput): string {
  const picks = input.lines.filter((l) => !("type" in l) && typeof l.screen === "string") as (PickLine & LogLine)[];
  const lastPick = new Map(picks.map((p) => [p.screen, p]));
  const approved = new Map<string, LogLine>();
  for (const l of input.lines) if (l.type === "compare-approved" && typeof l.screen === "string") approved.set(l.screen, l);
  const project = input.cwd.split(/[\\/]/).filter(Boolean).pop() ?? input.cwd;
  const title = `${project}: Visual Companion session, ${input.date.toISOString().slice(0, 10)}`;
  const note = (s: ExportInput["screens"][number]) => (s.combinedOf ? ` <span class="muted">(the mixed pick on ${esc(s.combinedOf)}, as the user saw it)</span>` : lastPick.get(s.file) ? "" : ' <span class="muted">(not sent)</span>');
  const toc = input.screens.map((s, i) => `<li><a href="#s${i + 1}">${esc(s.file)}</a>${note(s)}</li>`).join("");
  const sections = input.screens
    .map((s, i) => {
      const pick = lastPick.get(s.file) ?? null;
      const build = approved.get(s.file);
      return `<section class="screen" id="s${i + 1}">
<h2>${i + 1}. ${esc(s.file)}</h2>
<iframe sandbox title="${esc(s.file)}" loading="lazy" srcdoc="${esc(staticScreen(s.html, s.dir ?? input.contentDir, pick, input))}"></iframe>
${pick ? answer(pick, input.sessionDir) : s.combinedOf ? `<p class="muted">The pick on ${esc(s.combinedOf)} with the mixed parts swapped in, as the user looked at it before sending.</p>` : '<p class="muted">Not sent: Claude moved on, or the user left this screen.</p>'}
${build ? `<p><b>Build approved</b>${typeof build.head === "string" ? ` at <code>${esc(build.head.slice(0, 12))}</code>` : ""}.</p>` : ""}
${build ? buildCode(build, input.contentDir, `code-s${i + 1}`) : ""}
</section>`;
    })
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-src 'self' about: data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
body{margin:0 auto;max-width:1100px;padding:32px 24px 64px;font:14px/1.5 system-ui,-apple-system,sans-serif;color:#1d1d1f;background:#fafafa}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:0 0 10px}h3{font-size:15px}
.muted{color:#6e6e73}code{font:12px ui-monospace,Menlo,monospace;background:#eee;padding:1px 4px;border-radius:3px}
.record .md h1{font-size:16px;margin:14px 0 6px}.record .md h2{font-size:15px;margin:14px 0 6px}.record .md h3,.record .md h4{font-size:14px;margin:12px 0 4px}
.record .md ul,.record .md ol{padding-left:22px}.record .md li{margin:2px 0}.record .md li:has(>input[type=checkbox]){list-style:none;margin-left:-20px}
.record .md pre{white-space:pre-wrap;font:12px/1.5 ui-monospace,Menlo,monospace;background:#f5f5f7;border:1px solid #e5e5ea;border-radius:6px;padding:8px 10px}.record .md pre code{background:none;padding:0}
.screen,.contract,.record{background:#fff;border:1px solid #e5e5ea;border-radius:10px;padding:18px;margin:22px 0}
iframe{width:100%;height:560px;border:1px solid #d1d1d6;border-radius:6px;background:#fff;resize:vertical}
blockquote{margin:10px 0;padding:6px 12px;border-left:3px solid #0a84ff;background:#f2f7ff}
table{border-collapse:collapse;margin:10px 0;font-size:13px}th,td{border-bottom:1px solid #e5e5ea;padding:4px 10px;text-align:left}
.h{font-weight:600;margin:12px 0 4px}.state{font-size:12px;font-weight:600;color:#248a3d;text-transform:uppercase;margin-left:6px}
${CODE_CSS}
.drawings{display:flex;flex-wrap:wrap;gap:12px}figure{margin:0;max-width:320px}figure img{max-width:100%;border:1px solid #d1d1d6;border-radius:4px}
</style></head><body>
<h1>${esc(title)}</h1>
<p class="muted">Folder <code>${esc(input.cwd)}</code>${input.session ? ` · Claude Code session <code>${esc(input.session)}</code>` : ""} · ${input.screens.length} screen${input.screens.length === 1 ? "" : "s"}. Exported from Visual Companion; screens are static copies with the picks marked.</p>
${input.screens.length ? `<ol>${toc}</ol>` : "<p>No screens were shown in this session.</p>"}
${sections}
${input.contracts.map(contractHtml).join("\n")}
${(input.skillRecords ?? []).map(skillRecordHtml).join("\n")}
</body></html>
`;
}
