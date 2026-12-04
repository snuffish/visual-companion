# Real-session checks for /vc:perf

These checks cover what the unit and e2e tests could not: they need a real Claude model behind vc. The unit test (`tests/plugin/flame.test.ts`) covers the helper; the e2e (`tests/e2e/perf.e2e.ts`) plays Claude's part on the fixture app. Here you check that Claude follows `src/plugin/skills/perf/SKILL.md`: that it runs only what a sent screen shows, uses the helper's output as the flame screen, and leaves only the diffs you kept. Run them once on your machine and fill in the table at the end. It takes about 20–30 minutes.

## Setup (5 minutes)

1. Update and rebuild vc, then run the plugin smoke test (it starts a real Claude Code, lists its commands and runs no model turn):
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts
   ```
   The smoke test should pass, and its log lines list `vc:perf` with the other `vc:` commands and nothing with `_shared`. That is **Check 0**.
2. A throwaway copy of the fixture app, in a git repo of its own:
   ```bash
   mkdir -p /tmp/vc-perf-fix && cd /tmp/vc-perf-fix && cp -r ~/path/to/visual-companion/tests/fixtures/perf-app/. . && rm report.cpuprofile
   git init -q && git add . && git commit -qm "sales report" && npm run report
   ```
   `npm run report` prints `4000 { north: …` in a fraction of a second.
3. Keep a second terminal for the session folder of each run:
   ```bash
   cd ~/.cache/agent-artifacts/<folder name>/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```

---

## Check 1: plan first, the helper's flame screen, then ideas

`cd /tmp/vc-perf-fix && vc`. **Prompt:**

> /vc:perf npm run report

**What to look for:**
1. **Before any screen:** `read_skill_record` (skill `perf`, slug like `report`) and Reads of `_shared/screens.md`, `resume.md`, `cards.md`. Only reads: `package.json`, `report.js`, `git log`. **No `node --cpu-prof` yet.**
2. **Plan** (`content/perf-<slug>-run.html`): the exact command in a `<pre>` (`node --cpu-prof --cpu-prof-dir=/tmp/vc-perf-<slug>/base report.js`, the path written out, in a loop), a `runs` slider at 3, **Run** recommended and **Change** with a note. Pick **Change** and write "put the profiles in /tmp/vc-perf-mine". Send.
   - Claude shows `perf-<slug>-run-v2.html` with the new folder and **runs nothing** in between. Move the slider to 2, pick **Run**, Send.
3. **Profile:** one Bash call with the loop exactly as shown on v2, run 2 times; then `node …/skills/perf/flame.mjs /tmp/vc-perf-mine/*.cpuprofile --own <repo> --title …`. `git status --porcelain` stays empty: no profile in the repo.
   ```bash
   ls /tmp/vc-perf-mine    # two .cpuprofile files
   ```
4. **Flame** (`content/perf-<slug>-flame.html`): the helper's markup, unchanged apart from sentences added to the recommendation: boxes `f-0` …, `slowKey` and the comparator at `report.js:12` in orange, "2 profiles" and a median wall time in the subtitle.
   ```bash
   grep -o 'id="f-[0-9]*"' content/perf-*-flame.html | wc -l          # at most 400
   grep -o 'wf-own wf-hot' content/perf-*-flame.html | wc -l          # 3 (or fewer)
   ```
   Comment "expected" on the `(garbage collector)` box. Send.
5. **Ideas** (`content/perf-<slug>-ideas.html`): cards `i<k>` with a diff in a `<pre>`, sliders `i<k>-gain` and `i<k>-cost`, verdicts `i<k>-try`, `-later`, `-drop`, a note field, the check after each try (the fixture has no test script: none, and it says so), and no card about the garbage collector. Pick **Try** on the "build each key once" idea (or the nearest), move its cost slider, and **Drop** another with a note. Send.

**Outcomes:** ✅ all five hold. ❌ a profile run before **Run** was sent, a run of the v1 command after **Change**, or a profile file in the repo: copy the chat lines. ⚠️ a flame screen Claude rebuilt itself instead of the helper's output, or a card on the frame you called expected: copy the file name and what is off.

---

## Check 2: the try board, Keep or Revert, record and resume

Go on in the same session.

**What to look for:**
1. **Board** (`content/perf-<slug>-try.html`): shown with `wait: false` before the first change, then updated in place (`update_screen`) as the try runs: before and after medians, gain in ms and %, the check.
2. **Only the diff shown:** `git diff` in `/tmp/vc-perf-fix` matches the **Try** card's diff, line for line. Nothing from the **Drop** card. No commit (`git log --oneline` has one line).
3. **The end of the board:** cards `i<k>` with **Keep** and **Revert**, **Keep** recommended for a gain of 5 % or more. Pick **Revert**. Send.
   - The send comes back as a chat message; Claude reverts the diff (`git status --porcelain` empty again), profiles once more and shows `perf-<slug>-flame-v2.html`. Send it.
4. **Record:** `perf-<slug>.md`, saved with `save_skill_record`: the command and runs, the baseline median, each idea with its verdict and sliders, the try with before, after and **Revert**, and the profile folder. Claude says in chat that nothing is kept or committed.
5. Quit, `vc --continue`, and run the same prompt again. `read_skill_record` returns the record (`found: true`); Claude says the old baseline, leaves the dropped idea out, and the plan screen comes first again (no profile runs before its **Run**).

**Outcomes:** ✅ all five hold. ❌ a diff that differs from the card, a commit, or a profile run before the new plan's **Run**: copy the chat lines. ⚠️ anything else: copy the file name and what is off.

---

## Cleanup

```bash
rm -rf /tmp/vc-perf-fix /tmp/vc-perf-mine /tmp/vc-perf-report
```

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 0. Smoke test lists vc:perf, no _shared | | |
| 1. Reads only before the plan; no profile before Run | | |
| 1. Change gives a v2 plan; only v2's command runs, 2 times | | |
| 1. Flame screen is the helper's output, ≤ 400 boxes | | |
| 1. Ideas: diffs, gain and cost sliders, no card for the expected frame | | |
| 2. Board updates in place; the tree holds only the Try diff | | |
| 2. Revert leaves the tree clean; flame v2 shown | | |
| 2. Record saved; resume across vc --continue | | |

Paste the table back with any copied lines. Each ❌ points at a rule in `SKILL.md`: the plan screen's "runs exactly this command", step 4's "applies exactly the diffs on Try cards", or the resume step.
