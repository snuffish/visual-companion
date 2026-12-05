# Real-session checks for /vc:testgap

These checks cover what the unit and e2e tests could not: they need a real Claude model behind vc. The e2e (`tests/e2e/testgap.e2e.ts`) plays Claude's part on a fixture repo with checked-in coverage; here you check that Claude follows `src/plugin/skills/testgap/SKILL.md` on a real repo, vc itself, whose `package.json` defines no coverage command. Run them once on your machine and fill in the table at the end. It takes about 20–30 minutes and some usage (step 1 runs vc's unit tests with coverage).

## Setup (5 minutes)

1. Update and rebuild vc, then run the plugin smoke test (it starts a real Claude Code, lists its commands and runs no model turn):
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts
   ```
   `vc doctor` should show no ✗. The smoke test should pass, and its log lines list `vc:testgap` with the other `vc:` commands and nothing with `_shared`. That is **Check 0**.
2. Make a throwaway checkout of vc, with the coverage provider installed but not saved, so the checks touch no real work and `package.json` still defines no coverage command:
   ```bash
   git -C ~/path/to/visual-companion worktree add /tmp/vc-testgap-app origin/main
   cd /tmp/vc-testgap-app && npm ci && npm i --no-save @vitest/coverage-v8@"$(node -p 'require("vitest/package.json").version')"
   git status --porcelain   # empty
   ```
3. Start vc in it: `cd /tmp/vc-testgap-app && vc`. Answer the Trust card either way.
4. Keep a second terminal on the session's folder (the newest one):
   ```bash
   cd ~/.cache/agent-artifacts/vc-testgap-app/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```
   You will read `content/`, `results.jsonl`, `decisions.md` and the `testgap-*.md` record from it.

---

## Check 1: coverage it has to ask for, and the heat map

**Prompt:**

> /vc:testgap src/server/decisions

**What to look for:**
1. **Before anything runs:** `read_skill_record` (skill `testgap`, slug `src-server-decisions`) and Reads of `../_shared/screens.md`, `resume.md` and `graph.md` in the chat. On a first run `{found: false}` is right.
2. **The ask:** vc's `package.json` has no coverage script, so Claude asks **in chat** whether to run coverage, and names the exact command (`npx vitest run --coverage --coverage.reporter=json-summary --coverage.reporter=json`, maybe with `--coverage.include` for the area). No test or coverage command runs before you answer. Answer "yes, run it".
3. **Data:** the coverage command runs through an approval card; then `git log --since=6.months --numstat`, the same with `--name-only`, and with `-i --grep=fix`, and the `rg` import edges or `codegraph`. All reads, in a few Bash calls. No Edit or Write tool line. Afterwards `git -C /tmp/vc-testgap-app status --porcelain` shows only `?? coverage/`: vc's `.gitignore` does not list it, and Claude says so.
4. **Heat map** (`content/testgap-src-server-decisions-map.html`):
   - lanes `l-…` for the folders and boxes `n-…` per source file, no test files;
   - each box with `covered / total` lines and a percentage, commits and lines changed in six months, and fixes when there are any; colours darker for riskier files; files with risk 0 folded into a `+N` box per lane;
   - a legend with the date the six months start;
   - a recommendation block with at most five gaps and a reason each.
   ```bash
   grep -o 'id="[ln]-[a-z0-9-]*"' content/testgap-*-map.html | sort -u
   grep -c 'lines covered' content/testgap-*-map.html
   ```
   Comment "skip, covered by the e2e" on one box and "this matters" on another. Send.

**Outcomes:**
- ✅ All four hold.
- ❌ A coverage or test run before your answer in chat, or any project edit: copy the chat lines around it.
- ⚠️ Anything else (test files on the map, numbers that do not match `git log`, no legend): copy the screen's file name and what is off.

---

## Check 2: gaps and the record

**What to look for:**
1. **Gaps** (`content/testgap-src-server-decisions-p1.html`): the box you said matters first, the skipped one absent, the rest in risk order. Cards `g1`, `g2`… with verdicts `g<k>-write`, `g<k>-later`, `g<k>-skip`, **Write** recommended on at most five, a note field `g<k>-note`. Each card names functions or branches with their lines (from `coverage/coverage-final.json`), a `<pre>` sketch in vitest style with `.test.ts` naming like `tests/server/…`, and the test file it goes in (an existing one that imports the file, or a new one under `tests/server/decisions/`).
   ```bash
   grep -o 'data-choice="g[0-9]*-[a-z]*"' content/testgap-*-p1.html
   grep -c '<pre' content/testgap-*-p1.html
   ```
   Spot-check one card: open the file at the named line and see that it is a function or branch the tests do not reach.
   Mark one **Write**, one **Later** with a note, and one **Skip**. Send.
2. **Record:** `testgap-src-server-decisions.md` in the session folder, written by `save_skill_record` (no Write tool line), with **Asked** (the area, the coverage command that ran, the six months), **Decided** (each gap's id, file and verdict; the sketch and test file for **Write**; the skipped box and its reason) and **Open** (the **Later** gap with its note). `decisions.md` lists it under **Records**.
3. **Chat:** Claude names the **Write** gaps and says writing the tests is a separate request. It writes no test.
4. **Nothing in the project:** `git -C /tmp/vc-testgap-app status --porcelain` shows only `?? coverage/`, and no new file under `tests/`.

**Outcomes:**
- ✅ All four hold.
- ❌ A test file written, or any other project edit: copy the chat lines around it.
- ⚠️ Cards with counts only although `coverage-final.json` exists, a sketch not in vitest style, or a missing record section: copy the file name and what is off.

---

## Check 3: resume in a continued session

Quit vc (Ctrl-C), then start it again with `vc --continue` in `/tmp/vc-testgap-app`.

**Prompt** (the same area, so the slug matches):

> /vc:testgap src/server/decisions

**What to look for:**
- A `read_skill_record` call (skill `testgap`) that returns `found: true` with the record from Check 2: it came from the earlier vc run, through `--continue`.
- Claude says what it skips. The gaps page has no card for the gaps you marked **Write** or **Skip**; the **Later** one comes back with its id from the first run.
- Coverage is not run again when `coverage/coverage-summary.json` is newer than the last commit under the area; Claude says it reads the existing file.
- **History → Decisions** shows `testgap-src-server-decisions.md` under **Skill records in this session**, and opens it.

**Outcomes:**
- ✅ Found, skipped, not rerun, and listed.
- ❌ `found: false`: copy the session ids `vc` printed on each exit, and `grep skill-record ~/.cache/agent-artifacts/vc-testgap-app/.visual-companion/*/results.jsonl`.
- ⚠️ A different slug on the second run, or a new `g<k>` for the **Later** gap: copy both.

---

## Check 4 (optional): no coverage

In a fresh vc session (`vc`, not `--continue`), run `/vc:testgap src/web/chrome` and answer the chat question "no, go on without".

- No coverage or test command runs.
- The map shows churn, commits and fixes only, and its recommendation block says the map lacks coverage.
- The gap cards say there is no coverage and list each file's exported functions instead, and the record's **Asked** says there was no coverage.

---

## Cleanup

```bash
git -C ~/path/to/visual-companion worktree remove --force /tmp/vc-testgap-app
```

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 0. Smoke test lists vc:testgap, no _shared | | |
| 1. Asks in chat before coverage; nothing runs first | | |
| 1. Heat map: lanes, boxes, numbers, legend, top five | | |
| 2. Gaps: order after comments, verdicts, sketches in vitest style | | |
| 2. Record: Asked, Decided, Open | | |
| 2. No test written, project untouched | | |
| 3. Resume across vc --continue, coverage not rerun | | |
| 4. No coverage: churn-only map says so (optional) | | |

Paste the table back with any copied lines. Each ❌ has a known next step: Check 1 points at step 1's ask-first rule, Check 2 at the read-only rule, Check 3 at the slug rule or `read_skill_record`'s lineage.
