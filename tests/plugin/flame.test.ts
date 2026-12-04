import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

/** /vc:perf's helper (`src/plugin/skills/perf/flame.mjs`): a profile in, one screen of HTML out. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FLAME = join(ROOT, "src", "plugin", "skills", "perf", "flame.mjs");
const PROFILE = join(ROOT, "tests", "fixtures", "perf-app", "report.cpuprofile");

type Flame = (texts: string[], opts?: { own?: string; title?: string }) => { html: string; boxes: number; merged: { small: number; cap: number }; samples: number; hot: string[] };
// A plain .mjs with no type declarations: loaded by URL so the typecheck does not need one.
const mod = (await import(pathToFileURL(FLAME).href)) as { flame: Flame; MIN_SHARE: number; MAX_BOXES: number };
const { flame } = mod;

const ids = (html: string) => [...html.matchAll(/ id="(f-\d+)"/g)].map((m) => m[1]!);
/** The text of each box's label, in order. */
const labels = (html: string) => [...html.matchAll(/<span class="wf-fl">(.*?) <i>/g)].map((m) => m[1]!.replace(/ <small>.*<\/small>/, ""));

describe("flame.mjs", () => {
  it("is dependency-free plain Node: only node: imports", () => {
    const src = readFileSync(FLAME, "utf8");
    const imports = [...src.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const i of imports) expect(i).toMatch(/^node:/);
    expect(mod.MIN_SHARE).toBe(0.005);
    expect(mod.MAX_BOXES).toBe(400);
  });

  it("escapes function and file names in boxes, titles and the recommendation", () => {
    const evil = `<img src=x onerror="alert(1)"> (/repo/a"b'&<i>.py:3)`;
    const { html } = flame([`main (/repo/app.py:1);${evil} 10\n`], { own: "/repo" });
    expect(html).not.toContain("<img");
    expect(html).not.toContain(`"alert`);
    expect(html).not.toContain("<i>.py");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("a&quot;b&#39;&amp;&lt;i&gt;.py:3");
    // The same through a .cpuprofile, and a title from the command line.
    const profile = {
      nodes: [
        { id: 1, callFrame: { functionName: "(root)", url: "", lineNumber: -1 }, children: [2] },
        { id: 2, callFrame: { functionName: "</div><script>x()</script>", url: "file:///repo/%3Cb%3E.js", lineNumber: 4 }, children: [] },
      ],
      samples: [2, 2, 2],
      startTime: 0,
      endTime: 3000,
    };
    const out = flame([JSON.stringify(profile)], { own: "/repo", title: "<b>slow</b>" }).html;
    expect(out).not.toMatch(/<script|<\/div><script|<b>slow/);
    expect(out).toContain("&lt;/div&gt;&lt;script&gt;x()&lt;/script&gt;");
    expect(out).toContain("&lt;b&gt;.js:5");
    expect(out).toContain("<h2>&lt;b&gt;slow&lt;/b&gt;</h2>");
  });

  it("merges frames under 0.5 % of the total into their caller; 0.5 % itself stays", () => {
    const stacks = ["main;big 990", "main;edge 5", "main;tiny 4", "main;small;deep 1"].join("\n");
    const out = flame([stacks]);
    expect(out.samples).toBe(1000);
    expect(labels(out.html)).toEqual(["all", "main", "big", "edge"]);
    expect(ids(out.html)).toEqual(["f-0", "f-1", "f-2", "f-3"]);
    // tiny, small and small's deep: three frames merged; main stays as wide as all of it.
    expect(out.merged).toEqual({ small: 3, cap: 0 });
    expect(out.html).toMatch(/id="f-1" style="width:100\.000%"/);
    expect(out.html).toMatch(/id="f-2" style="width:99\.000%"/);
    expect(out.html).toMatch(/id="f-3" style="width:0\.500%"/);
    // Too narrow for text: the box keeps its colour and tooltip.
    expect(out.html).toMatch(/class="wf-f wf-thin" id="f-3"[^>]*title="edge: 0\.50 % \(5 samples\)"/);
  });

  it("draws at most 400 boxes: the widest, callers before callees, the rest merged into the caller", () => {
    // 100 chains of 10 frames, each chain 1 % of the time: 1002 frames, none under 0.5 %.
    const stacks = Array.from({ length: 100 }, (_, c) => `r;${Array.from({ length: 10 }, (_, d) => `c${c}_${d}`).join(";")} 1`).join("\n");
    const out = flame([stacks]);
    expect(out.boxes).toBe(400);
    expect(ids(out.html)).toHaveLength(400);
    expect(new Set(ids(out.html)).size).toBe(400);
    expect(out.merged.cap).toBe(1002 - 400);
    const shown = new Set(labels(out.html));
    // On a tie the shallower frame wins, so every chain keeps its first three frames.
    for (let c = 0; c < 100; c++) for (const d of [0, 1, 2]) expect(shown.has(`c${c}_${d}`), `c${c}_${d}`).toBe(true);
    expect(shown.has("c0_9")).toBe(false);
    // A deep single stack is cut at 400 too.
    const deep = flame([`${Array.from({ length: 450 }, (_, i) => `d${i}`).join(";")} 3`]);
    expect(deep.boxes).toBe(400);
    expect(labels(deep.html).at(-1)).toBe("d398");
  });

  it("reads a V8 .cpuprofile: the fixture's slow function is the repo's own and recommended", () => {
    const out = flame([readFileSync(PROFILE, "utf8")], { own: "/work/sales-report" });
    expect(out.boxes).toBeLessThanOrEqual(400);
    expect(out.merged.small).toBeGreaterThan(0);
    expect(out.html).toMatch(/class="wf-f wf-own wf-hot" id="f-\d+"[^>]*><span class="wf-fl">slowKey <small>report\.js:5<\/small>/);
    expect(out.html).toContain("idle time left out");
    expect(out.html).toMatch(/My recommendation: start with .*<code>slowKey<\/code>/);
    expect(out.hot).toHaveLength(3);
    // Node's own frames are not the repo's.
    expect(out.html).toMatch(/class="wf-f" id="f-\d+"[^>]*><span class="wf-fl">\(garbage collector\)/);
  });

  it("reads collapsed stacks: py-spy's `func (file:line)` and perf's plain names with `_[k]`", () => {
    const pyspy = ["main (/srv/app/run.py:10);load (/srv/app/data.py:3) 30", "main (/srv/app/run.py:10);parse (/usr/lib/python3/json/decoder.py:337) 70"].join("\n");
    const py = flame([pyspy], { own: "/srv/app" });
    expect(labels(py.html)).toEqual(["all", "main", "parse", "load"]);
    expect(py.html).toContain("<small>data.py:3</small>");
    expect(py.html).toContain("<small>json/decoder.py:337</small>");
    expect(py.hot).toEqual(["f-3", "f-1"]);
    const perf = flame(["# perf script | stackcollapse-perf.pl\nmain;do_work_[k];memcpy 40\nmain;do_work_[k] 10\n"]);
    expect(labels(perf.html)).toEqual(["all", "main", "do_work", "memcpy"]);
    expect(perf.html).toContain("50 samples");
    expect(perf.html).toContain("None of the widest frames is the repo's own code");
    // Two profiles of the same command add up.
    expect(flame(["a;b 2", "a;b 3\na;c 5"]).samples).toBe(10);
  });

  it("runs as a command: HTML on stdout, a summary on stderr, exit 2 without a profile", () => {
    const run = spawnSync(process.execPath, [FLAME, PROFILE, "--own", "/work/sales-report", "--title", "npm run report"], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/^<style>/);
    expect(run.stdout).toContain("<h2>npm run report</h2>");
    expect(run.stderr).toMatch(/^flame\.mjs: \d+ samples, \d+ boxes, \d+ frames merged under 0\.5 %/);
    const none = spawnSync(process.execPath, [FLAME], { encoding: "utf8" });
    expect(none.status).toBe(2);
    const bad = spawnSync(process.execPath, [FLAME, FLAME], { encoding: "utf8" });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("not a collapsed stack line");
  });
});
