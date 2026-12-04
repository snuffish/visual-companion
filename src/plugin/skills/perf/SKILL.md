---
name: perf
description: Find why a command, test or local URL is slow in vc's pane - an approved profile command, the profile drawn as a flame graph screen, one card per idea with gain and cost sliders, then the picked ideas tried one at a time with before and after times. Runs only the profile and the changes shown on a sent screen, and commits nothing. Use for /vc:perf, "why is this slow?", "profile this", "make this test faster", "show me a flame graph".
argument-hint: <command, test or local URL>
---

# /vc:perf: profile a slow path, then try fixes and measure them

The arguments name what is slow: a command (`npm run report`), a test (`vitest run tests/cart.test.ts`) or a URL the repo serves (`http://localhost:3000/orders`). With none, ask in chat what is slow, and wait for the answer. Steps 1, 3, 4 and 5 are screens (`../_shared/screens.md`, Opening); step 5 does not block until its last update.

This skill reads until a screen approves a run. It runs no profile, and edits no project file, that was not on a sent screen: the plan screen (step 1) approves the profile command, the ideas screen (step 4) approves each change exactly as its diff shows. Commands still go through vc's approval cards. It commits nothing.

## Every screen

- Follow `../_shared/screens.md`: the prefix is `perf-<slug>-`, where `<slug>` names what is slow in a few words (`perf-report-run.html`, `perf-orders-page-flame.html`).
- Ids: `f-<k>` for a frame, as the helper numbers it (`f-0` is the whole profile), and `i<k>` for an idea. A frame id belongs to one profile: say which flame screen an `f-<k>` is on when you name it later. An idea keeps its number between versions and runs.

## The helper

`flame.mjs` in this skill's folder turns a profile into the flame screen's HTML. Run it with plain Node, as its own Bash call:

```bash
node <this skill's folder>/flame.mjs <dir>/*.cpuprofile --own <repo root> --title "<what is slow>"
```

- It reads V8 `.cpuprofile` files (`node --cpu-prof`) and collapsed stacks, one `a;b;c <count>` line per stack (`py-spy record --format raw`, `perf script | stackcollapse-perf.pl`). Several files of the same command add up.
- Its stdout is the whole screen: a line with the samples and the wall time (the median of several profiles), a recommendation block naming the three frames of the repo's own code (under `--own`, not in `node_modules`) with the most time in the function itself, a legend, and one `<div id="f-<k>">` per frame, as wide as its share of its caller. Frames under 0.5 % merge into their caller; at most 400 boxes. It escapes every function and file name.
- Its stderr is one summary line. It writes no file.
- Pass its stdout to `mcp__vc__show_screen` as it is; you may add sentences to its recommendation block, but do not rebuild the boxes, so the ids stay the helper's.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `perf`, slug `<slug>`, and the files the slow path runs through for `mcp__vc__why`. Ideas the record lists as **Drop** stay out; ideas tried and reverted come back only with a reason. A record with a baseline: say it, and that the new baseline replaces it.
1. **Plan** (`perf-<slug>-run.html`). Before it, only read: the manifest's scripts, the test or the route's handler, `git log -n 5 -- <files>`. Then show:
   - The exact profile command in a `<pre>`, with every path written out, and where the profiles go: a folder outside the repo, `${TMPDIR:-/tmp}/vc-perf-<slug>/base`, written out in full. Pick the profiler for the runtime:
     - Node script: `node --cpu-prof --cpu-prof-dir=<dir> <script> <args>`.
     - npm script or Node test runner: `NODE_OPTIONS="--cpu-prof --cpu-prof-dir=<dir>" npm run <script>` (one profile per Node process; the helper adds them up).
     - Python: `py-spy record --format raw -o <dir>/run-<n>.txt -- python <script>`.
     - Native code on Linux: `perf record -g -o <dir>/perf.data -- <command>`, then `perf script -i <dir>/perf.data | stackcollapse-perf.pl > <dir>/run-<n>.txt`.
     - A local URL: start the repo's server under `node --cpu-prof`, request the URL with `curl -s -o /dev/null -w '%{time_total}\n'` once per run, then stop the server with SIGINT so Node writes the profile. Only `localhost`, `127.0.0.1` or `[::1]`; for any other host, say in chat that this skill does not profile it, and stop.
     - A profiler that is not installed: say so on the screen and offer the Node one if it fits, or stop. Never install one from this skill.
   - How often it runs: a slider `<input type="range" name="runs" min="1" max="10" value="3">`, and the loop that repeats the command that many times, in the `<pre>`.
   - One `.options` with **Run** (`run-go`, recommended) and **Change** (`run-change`), and a `<textarea name="run-note">` for what to change.
   - One line at the top: "Send runs exactly this command, as many times as the slider says, and nothing else."
   - The send: **Run** approves exactly the command shown and the `runs` count sent. **Change**, a note or a comment: show a new version of this screen (`-v2`), and run nothing until **Run** is sent on it.
2. **Profile.** Run the approved command, `runs` times, as one Bash call with the loop shown, then the helper on what it wrote. Read nothing else into the profile folder. A run that fails: show its last 40 lines in chat and stop; do not run anything else.
3. **Flame** (`perf-<slug>-flame.html`). The helper's output, with `--own` set to the repo root and `--title` to the command. Add to its recommendation block, in a sentence or two, why those frames: the line in them that does the work, read from the file.
   - The send: a comment names a frame by its id (`#f-<k>`, or `#f-<k> > span` for its label); one that says a frame is expected keeps it out of step 4; a question gets an answer on the ideas screen.
4. **Ideas** (`perf-<slug>-ideas.html`). Two to eight item cards (`../_shared/cards.md`): prefix `i`, verdicts **Try**, **Later** and **Drop** (`i1-try`, `i1-later`, `i1-drop`), and the note field `i1-note`.
   - Each card: the frames it is about (`f-<k>` and the function); the idea in one line; the exact change as a diff in a `<pre>`, with the file and lines; what it saves, from the frame's share (a frame at 40 % can save at most 40 %).
   - Two sliders per card, set to your estimate, so the user can correct it (as `/vc:debug` step 2): `<input type="range" name="i1-gain" min="1" max="5" value="…">` (1 small to 5 large) and `name="i1-cost"` (1 cheap to 5 dear, with the risk of breaking something).
   - The recommendation block: the largest gain for the lowest cost first, and that card's **Try** marked with `data-confidence` (*Every option screen carries a recommendation*). When `mcp__vc__why` names an active decision record that owns a changed file, name it on that card.
   - Under the cards, the check that runs after each try in a `<pre>`: the repo's test command for the files changed (from the manifest's scripts), or none, and say so.
   - One line at the top: "Send applies the diffs on the cards marked Try, one at a time, and after each runs the same profile command and the check shown. Nothing is committed."
   - The send approves exactly the diffs on **Try** cards, the profile command and `runs` from step 1, and the check shown. A **Try** card with a note that changes the diff comes back as a new version of this screen first.
5. **Try** (`perf-<slug>-try.html`, `wait: false`). Show it before the first change, then keep it current with `mcp__vc__update_screen`. Per **Try**, in the order of the cards:
   - apply its diff as shown, run the approved profile command into `${TMPDIR:-/tmp}/vc-perf-<slug>/try-i<k>`, then the check;
   - on the board: the idea, before and after (the median wall time of the runs, and the frame's share from the helper's summary), the gain in ms and %, and the check's result (its last 20 lines when red);
   - a red check: revert that diff at once (`git diff` shows it gone), mark the row reverted, and go on with the next.
   - Each try is measured against the one before it, so gains add up in order.
   - When all are done, ask on the board: one item card per tried idea (`../_shared/cards.md`), prefix `i`, verdicts **Keep** and **Revert** (`i1-keep`, `i1-revert`); recommend **Keep** for a gain of 5 % or more with a green check, **Revert** otherwise. The user's send reaches you as a chat message.
   - After the send: revert the diffs picked **Revert**, profile the kept state once more as in step 2, and show it as `perf-<slug>-flame-v2.html` (helper output, plain send), so the user sees where the time went.
6. **Record.** Save it with `mcp__vc__save_skill_record` (`../_shared/record.md`): skill `perf`, slug `<slug>`. Besides the sections: the command and `runs`; the baseline median and the top frames; each idea with its id, verdict, gain and cost sliders and note; each try with before, after, gain, check and Keep or Revert; the final median; and the profile folder. Save it again after step 4 and after the board's send, so a run stopped part way leaves one.
   - Then say in chat what is kept, that it is not committed, and the total gain. Committing is the user's call.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__update_screen`, `mcp__vc__why`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Decision records* (`src/server/agent/prompt.md`).
- Shared parts: `../_shared/screens.md`, `resume.md`, `cards.md`, `record.md`.
- The helper: `flame.mjs` in this folder; its tests are `tests/plugin/flame.test.ts`.
- V8's `.cpuprofile`: `nodes` (each with `callFrame.functionName`, `url`, 0-based `lineNumber`, and `children`), `samples` (a node id per sample), `startTime` and `endTime` in µs; written by `node --cpu-prof` (Node's CLI docs, `--cpu-prof`, `--cpu-prof-dir`, `--cpu-prof-interval`).
- Collapsed stacks: Brendan Gregg's FlameGraph `stackcollapse-*.pl` format, and py-spy's `record --format raw`.
- Sliders on cards and the `wait: false` board with `update_screen`: `/vc:debug` steps 2 and 4.
- A comment names the nearest unique `id`: `src/runtime/dom.ts`, `selectorFor`.
