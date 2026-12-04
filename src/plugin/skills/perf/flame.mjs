#!/usr/bin/env node
// flame.mjs: one vc screen of a CPU profile, as a flame graph of plain <div>s.
//
//   node flame.mjs <profile>... [--own <dir>] [--title <text>]
//
// Each <profile> is a V8 `.cpuprofile` (`node --cpu-prof`) or collapsed stacks, one `a;b;c <count>`
// line per stack (`perf script | stackcollapse-perf.pl`, `py-spy record --format raw`). Several
// profiles of the same command are added up. `--own <dir>` marks frames whose file is under <dir>
// (and not in node_modules) as the repo's own code; the recommendation names the three of those with
// the most time in the function itself. The HTML fragment goes to stdout, a one-line summary to stderr.
//
// One `<div id="f-<k>">` per frame, as wide as its share of its caller; `f-0` is the whole profile.
// Frames under 0.5 % of the total merge into their caller, and at most 400 boxes are drawn. Function
// and file names are escaped. Plain Node, no dependencies.

import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const MIN_SHARE = 0.005;
export const MAX_BOXES = 400;
/** Boxes narrower than this share of the total keep their colour and tooltip but show no text. */
export const THIN_SHARE = 0.03;

/** Text for HTML content and double- or single-quoted attributes. */
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const node = (name, file, line) => ({ name, file, line, total: 0, self: 0, kids: new Map() });

/** Adds one stack (outermost frame first) with its weight to the tree. */
function addStack(root, frames, weight) {
  root.total += weight;
  let at = root;
  for (const f of frames) {
    const key = `${f.name}\0${f.file}\0${f.line}`;
    let next = at.kids.get(key);
    if (!next) at.kids.set(key, (next = node(f.name, f.file, f.line)));
    next.total += weight;
    at = next;
  }
  at.self += weight;
}

/** A file URL or path as a path; other names (`node:fs`, `native …`) as they are. */
const toPath = (url) => {
  if (!url) return "";
  if (url.startsWith("file://")) {
    try {
      return fileURLToPath(url);
    } catch {
      return url;
    }
  }
  return url;
};

/** V8's `.cpuprofile`: a tree of call frames, and one node id per sample. `(idle)` is left out. */
function addCpuProfile(root, p) {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const counts = new Map();
  if (Array.isArray(p.samples) && p.samples.length) for (const id of p.samples) counts.set(id, (counts.get(id) ?? 0) + 1);
  else for (const n of p.nodes) if (n.hitCount) counts.set(n.id, n.hitCount);
  let idle = 0;
  let samples = 0;
  for (const [id, count] of counts) {
    const frames = [];
    for (let at = id; at !== undefined; at = parent.get(at)) {
      const cf = byId.get(at)?.callFrame;
      if (!cf || cf.functionName === "(root)") continue;
      frames.unshift({ name: cf.functionName || "(anonymous)", file: toPath(cf.url), line: cf.url && cf.lineNumber >= 0 ? cf.lineNumber + 1 : 0 });
    }
    if (frames.length === 1 && frames[0].name === "(idle)") {
      idle += count;
      continue;
    }
    samples += count;
    addStack(root, frames, count);
  }
  const wall = typeof p.endTime === "number" && typeof p.startTime === "number" ? (p.endTime - p.startTime) / 1000 : null;
  // Milliseconds per sample: the profile's time spread over all its samples, idle ones included.
  return { samples, idle, wall, msPerSample: wall !== null && samples + idle > 0 ? wall / (samples + idle) : null };
}

/** `func (file:line)` (py-spy), `func` (perf); perf's `_[k]`-style suffixes are dropped. */
function parseFrame(s) {
  const m = /^(.*?) \(([^()]*?)(?::(\d+))?\)$/.exec(s);
  if (m && m[1]) return { name: m[1], file: m[2], line: m[3] ? Number(m[3]) : 0 };
  return { name: s.replace(/_\[[a-z]\]$/, ""), file: "", line: 0 };
}

/** Collapsed stacks: `a;b;c 12` per line, outermost frame first. */
function addCollapsed(root, text) {
  let samples = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(.*\S)\s+(\d+(?:\.\d+)?)$/.exec(line);
    if (!m) throw new Error(`not a collapsed stack line: ${line.slice(0, 80)}`);
    const weight = Number(m[2]);
    if (!(weight > 0)) continue;
    samples += weight;
    addStack(root, m[1].split(";").filter(Boolean).map(parseFrame), weight);
  }
  return { samples, idle: 0, wall: null, msPerSample: null };
}

/** Reads each input's text into one tree. */
export function buildTree(texts) {
  const root = node("all", "", 0);
  const runs = texts.map((text) => {
    const t = text.trimStart();
    if (t.startsWith("{")) {
      const p = JSON.parse(t);
      if (!Array.isArray(p.nodes)) throw new Error("a .cpuprofile has a nodes array");
      return addCpuProfile(root, p);
    }
    return addCollapsed(root, text);
  });
  return { root, runs };
}

/**
 * The boxes to draw: frames of at least `minShare` of the total, then the `maxBoxes` widest. A frame
 * left out adds its time to its caller's `hidden`. Returns the kept frames in preorder, numbered.
 */
export function prune(root, { minShare = MIN_SHARE, maxBoxes = MAX_BOXES } = {}) {
  const total = root.total || 1;
  const all = [];
  const walk = (n, depth, parent) => {
    n.hidden = 0;
    n.parent = parent;
    all.push({ n, depth, order: all.length });
    for (const kid of n.kids.values()) {
      if (kid.total / total < minShare) n.hidden += kid.total;
      else walk(kid, depth + 1, n);
    }
  };
  walk(root, 0, null);
  const merged = { small: 0, cap: 0 };
  const countBelow = (n) => [...n.kids.values()].reduce((a, k) => a + 1 + countBelow(k), 0);
  for (const { n } of all) for (const kid of n.kids.values()) if (kid.total / total < minShare) merged.small += 1 + countBelow(kid);
  // A caller is at least as wide as its callee, and comes first on a tie: the kept set has every caller.
  const ranked = [...all].sort((a, b) => b.n.total - a.n.total || a.depth - b.depth || a.order - b.order);
  const keep = new Set(ranked.slice(0, Math.max(1, maxBoxes)).map((x) => x.n));
  for (const { n } of ranked.slice(maxBoxes)) {
    merged.cap++;
    if (keep.has(n.parent)) n.parent.hidden += n.total;
  }
  const out = [];
  const number = (n) => {
    n.k = out.length;
    out.push(n);
    n.shown = [...n.kids.values()].filter((k) => keep.has(k)).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    n.shown.forEach(number);
  };
  number(root);
  return { boxes: out, merged };
}

/** Under the repo (`own`) and not a dependency. */
const isOwn = (file, own) => !!own && !!file && (file === own || file.startsWith(own + sep)) && !file.split(sep).includes("node_modules");

/** The file as shown in a box: relative to the repo for its own code, else the last two parts. */
function shortFile(file, own) {
  if (!file) return "";
  if (isOwn(file, own)) return relative(own, file);
  const parts = file.split(/[\\/]/);
  return parts.length > 2 ? parts.slice(-2).join("/") : file;
}

const pct = (x) => (x >= 0.1 ? (x * 100).toFixed(1) : (x * 100).toFixed(2));

export const FLAME_STYLE = `<style>
  .wf-flame{border:1px solid var(--border);border-radius:8px;padding:6px;background:var(--bg-secondary);overflow:hidden}
  .wf-flame .wf-kids{display:flex}
  .wf-f{flex:none;min-width:0;box-sizing:border-box}
  .wf-f>.wf-fl{display:block;height:22px;line-height:22px;margin:0 1px 1px 0;padding:0 5px;border-radius:3px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:12px;background:#dfe3e8;color:#1d1d1f;cursor:default}
  .wf-f>.wf-fl small{color:#555;font-size:11px}
  .wf-f>.wf-fl i{font-style:normal;color:#555;font-size:11px}
  .wf-f.wf-own>.wf-fl{background:#fbbf77}
  .wf-f.wf-hot>.wf-fl{background:#f28b5b}
  .wf-f.wf-thin>.wf-fl{padding:0}
  .wf-f.wf-thin>.wf-fl,.wf-f.wf-thin>.wf-fl *{font-size:0}
  #f-0>.wf-fl{background:#c8cdd3}
  .wf-legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;margin:8px 0 10px;color:var(--text-secondary)}
  .wf-legend span{display:inline-flex;align-items:center;gap:6px}
  .wf-legend b{display:inline-block;width:12px;height:12px;border-radius:3px}
</style>`;

/** The whole screen: title, how to read it, recommendation, legend, the flame graph. */
export function flame(texts, { own, title = "Where the time goes", minShare = MIN_SHARE, maxBoxes = MAX_BOXES } = {}) {
  const ownDir = own ? resolve(own) : "";
  const { root, runs } = buildTree(texts);
  if (!root.total) throw new Error("the profile has no samples");
  const { boxes, merged } = prune(root, { minShare, maxBoxes });
  const msPer = runs.every((r) => r.msPerSample !== null) ? runs.reduce((a, r) => a + r.msPerSample, 0) / runs.length : null;
  const amount = (w) => (msPer !== null ? `${Math.round(w * msPer)} ms` : `${w} samples`);
  const label = (n) => (n.k === 0 ? "all" : `${n.name}${n.file ? ` ${shortFile(n.file, ownDir)}:${n.line}` : ""}`);

  const selfShown = (n) => n.total - n.shown.reduce((a, k) => a + k.total, 0);
  const hot = boxes.filter((n) => n.k > 0 && isOwn(n.file, ownDir)).sort((a, b) => selfShown(b) - selfShown(a) || a.k - b.k).slice(0, 3);
  const hotSet = new Set(hot);
  /** A frame's name for the recommendation; an anonymous function by where it is. */
  const called = (n) => (n.name === "(anonymous)" ? `the function at ${shortFile(n.file, ownDir)}:${n.line}` : n.name);

  const box = (n, parentTotal) => {
    const share = n.total / root.total;
    const cls = ["wf-f", n.k > 0 && isOwn(n.file, ownDir) ? "wf-own" : "", hotSet.has(n) ? "wf-hot" : "", share < THIN_SHARE ? "wf-thin" : ""].filter(Boolean).join(" ");
    const where = n.file ? ` <small>${esc(shortFile(n.file, ownDir))}:${n.line}</small>` : "";
    const tip = `${label(n)}: ${pct(share)} % (${amount(n.total)})${n.file ? `\n${n.file}:${n.line}` : ""}`;
    const kids = n.shown.length ? `<div class="wf-kids">${n.shown.map((k) => box(k, n.total)).join("")}</div>` : "";
    return `<div class="${cls}" id="f-${n.k}" style="width:${((n.total / parentTotal) * 100).toFixed(3)}%" title="${esc(tip)}"><span class="wf-fl">${esc(n.k === 0 ? "all" : n.name)}${where} <i>${pct(share)} %</i></span>${kids}</div>`;
  };

  const samples = runs.reduce((a, r) => a + r.samples, 0);
  const walls = runs.map((r) => r.wall).filter((w) => w !== null).sort((a, b) => a - b);
  const median = walls.length ? walls[Math.floor((walls.length - 1) / 2)] : null;
  const facts = [
    `${runs.length} ${runs.length === 1 ? "profile" : "profiles"}`,
    `${samples} samples`,
    ...(median !== null ? [`${Math.round(median)} ms ${runs.length > 1 ? "median wall time" : "wall time"}`] : []),
    ...(runs.some((r) => r.idle) ? ["idle time left out"] : []),
    `${boxes.length} boxes; frames under ${(minShare * 100).toFixed(1)} % merged into their caller`,
  ];
  const rec = hot.length
    ? `<div class="recommend"><b>My recommendation: start with ${hot.map((n) => `<code>${esc(called(n))}</code>`).join(", ")}.</b> The repo's own frames with the most time in the function itself: ${hot
        .map((n) => `<code>f-${n.k}</code> ${esc(n.name)} (${esc(shortFile(n.file, ownDir))}:${n.line}), ${pct(selfShown(n) / root.total)} %`)
        .join("; ")}.</div>`
    : `<div class="recommend"><b>None of the widest frames is the repo's own code.</b> The time is in dependencies or the runtime; look at which of your calls lead there.</div>`;
  const html = `${FLAME_STYLE}
<h2>${esc(title)}</h2>
<p class="subtitle">Each box is a function, as wide as its share of the time; the functions it calls sit below it. Comment on a box to ask about it or to say it is expected. ${esc(facts.join(" · "))}.</p>
${rec}
<div class="wf-legend"><span><b style="background:#f28b5b"></b>The three above</span><span><b style="background:#fbbf77"></b>The repo's own code</span><span><b style="background:#dfe3e8"></b>Dependencies and the runtime</span></div>
<div class="wf-flame">${box(root, root.total)}</div>
`;
  return { html, boxes: boxes.length, merged, samples, hot: hot.map((n) => `f-${n.k}`) };
}

function main(argv) {
  const files = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--own") opts.own = argv[++i];
    else if (a === "--title") opts.title = argv[++i];
    else if (a === "-h" || a === "--help") {
      process.stdout.write("usage: node flame.mjs <profile.cpuprofile | stacks.txt>... [--own <repo dir>] [--title <text>]\n");
      return 0;
    } else files.push(a);
  }
  if (!files.length) {
    process.stderr.write("flame.mjs: name at least one .cpuprofile or collapsed-stacks file\n");
    return 2;
  }
  try {
    const out = flame(
      files.map((f) => readFileSync(f, "utf8")),
      opts,
    );
    process.stdout.write(out.html);
    process.stderr.write(`flame.mjs: ${out.samples} samples, ${out.boxes} boxes, ${out.merged.small} frames merged under ${MIN_SHARE * 100} %, ${out.merged.cap} over the ${MAX_BOXES}-box cap; recommended ${out.hot.join(", ") || "none"}\n`);
    return 0;
  } catch (e) {
    process.stderr.write(`flame.mjs: ${e.message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
