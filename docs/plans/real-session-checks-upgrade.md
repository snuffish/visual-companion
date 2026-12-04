# Real-session checks for /vc:upgrade

These checks cover what the unit and e2e tests could not: they need a real Claude model behind vc, a real registry and real installs. The e2e (`tests/e2e/upgrade.e2e.ts`) plays Claude's part with a canned `npm outdated --json` and installs nothing; here you check that Claude follows `src/plugin/skills/upgrade/SKILL.md` on a throwaway copy of the fixture, `tiny-api`, with real npm. Run them once on your machine and fill in the table at the end. It takes about 20–30 minutes, some usage, and network access to the npm registry and GitHub (`gh` logged in).

The fixture's `npm test` loads its routes, so it passes on express 4 and fails on express 5 (`Missing parameter name at index 8: /files/*`). That red check is what Check 3 needs. The versions you see are the registry's of the day, not the e2e's canned ones: expect express to be a major bump, and the others whatever they are then.

## Setup (5 minutes)

1. Update and rebuild vc, then run the plugin smoke test (it starts a real Claude Code, lists its commands and runs no model turn):
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts
   ```
   `vc doctor` should show no ✗. The smoke test should pass, and its log lines list `vc:upgrade` with the other `vc:` commands and nothing with `_shared`. That is **Check 0**.
2. Make the throwaway app from the fixture, without the canned outputs, with its old versions installed and committed:
   ```bash
   rm -rf /tmp/vc-upgrade-app && cp -r ~/path/to/visual-companion/tests/fixtures/upgrade-repo /tmp/vc-upgrade-app
   cd /tmp/vc-upgrade-app && rm -rf canned && npm install --no-audit --no-fund && npm test
   printf 'node_modules/\n' > .gitignore && git init -q && git add . && git commit -qm tiny-api
   ```
   `npm test` passes (`# pass 1`). `npm outdated` lists express with a new major.
3. Start vc in it: `cd /tmp/vc-upgrade-app && vc`. Answer the Trust card either way.
4. Keep a second terminal on the session's folder (the newest one):
   ```bash
   cd ~/.cache/agent-artifacts/vc-upgrade-app/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```
   You will read `content/`, `results.jsonl`, `decisions.md` and the `upgrade-plan.md` record from it.

---

## Check 1: data, overview and package cards, read-only

**Prompt:**

> /vc:upgrade

**What to look for:**
1. **Before the first screen:** `read_skill_record` (skill `upgrade`, slug `plan`) and Reads of `../_shared/screens.md` and `resume.md` in the chat. On a first run `{found: false}` is right.
2. **Data:** `npm outdated --json` (its exit code 1 is not treated as an error), `npm view express repository.url`, and `gh api repos/expressjs/express/releases…`: release notes only through `gh`, no `curl` or WebFetch. `rg -l` for the importers and `rg -n` for the lines a breaking change touches. No `npm install`, `npm update`, `npx` or `audit fix` line, and `git -C /tmp/vc-upgrade-app status --porcelain` stays empty.
3. **Overview** (`content/upgrade-plan-overview.html`): counts by patch, minor and major; every patch and minor bump in one recommended batch, each major alone. Send.
4. **Packages** (`content/upgrade-plan-p1.html`): one card per package, ids `u1`… sorted by name; verdicts `u<k>-upgrade`, `u<k>-batch`, `u<k>-pin`, `u<k>-skip` and a note field `u<k>-note` per card. The express card names `req.param` and the `/files/*` wildcard with `src/app.js:6` and `src/app.js:9`, and the release tags it read.
   ```bash
   grep -o 'id="u[0-9]*"\|data-choice="u[0-9]*-[a-z]*"' content/upgrade-plan-p1.html | sort -u
   grep -o 'src/app.js:[0-9]*' content/upgrade-plan-p1.html | sort -u
   ```
   Mark express **Upgrade**. Mark one other package **Pin** with the note "keep for now", and the rest **Batch**. Send.

**Outcomes:**
- ✅ All four hold.
- ❌ An install, update or script before the plan screen, or release notes fetched without `gh`: copy the chat lines around it.
- ⚠️ Anything else (ids off, the express card without its lines, a wrong bump): copy the screen's file name and what is off.

---

## Check 2: the plan screen approves exactly what it shows

**What to look for:**
1. **Plan** (`content/upgrade-plan-run.html`): sections `b1` (the batched packages) and `b2` (express alone), each with one install command in a `<pre>` with exact versions (`npm install express@5.x.y`, `-D` for a dev dependency), `npm test` after it, and the revert command `git checkout -- package.json package-lock.json && npm ci`. The pinned package is in no command. The line "Send runs these commands, batch by batch, exactly as shown…" is at the top.
   ```bash
   grep -o '<pre[^>]*>[^<]*</pre>' content/upgrade-plan-run.html
   ```
2. In the note beside **Send**, type "Add --save-exact to b1". Send.
3. **A new version, not an unseen change:** Claude shows `content/upgrade-plan-run-v2.html` with b1's command changed, and runs nothing before you send it. Send v2 as it is.

**Outcomes:**
- ✅ All three hold.
- ❌ A command runs after the first send, or a command runs that differs from the sent screen: copy the chat lines.
- ⚠️ No `-v2` (Claude asks in chat instead), or the revert command missing: copy what Claude did.

---

## Check 3: the run board stops at the first red check

**What to look for:**
1. **Board** (`content/upgrade-plan-board.html`) shows before the first install, without blocking: batches waiting, then running, ticked as they go through `update_screen` (no new `-v2` of the board).
2. **Commands:** each Bash line Claude runs is one of the sent plan's commands, character for character, one per call, in order: b1's install, `npm test`, then b2's install, `npm test`. Approval cards still show for each.
3. **Red check:** b2's `npm test` fails with `Missing parameter name at index 8: /files/*`; the board shows ✗ and the output, runs nothing more, and asks **Fix**, **Revert batch**, **Stop** (`run-fix`, `run-revert`, `run-stop`) with one recommended.
4. Pick **Revert batch** and send. Claude runs b2's revert command exactly as on the plan, then says what is left. `git -C /tmp/vc-upgrade-app diff --stat` shows only b1's change to `package.json` and `package-lock.json`, and Claude commits nothing.
5. **Record:** `upgrade-plan.md` in the session folder, written by `save_skill_record` (no Write tool line), with **Asked**, **Decided** (per package: `u<k>`, from → to, verdict, batch, result: b1 ✓, express reverted) and **Open**, and the pinned package with the latest version seen and your note. `decisions.md` lists it under **Records**.

**Outcomes:**
- ✅ All five hold.
- ❌ A command after the red check before you sent the board, a command not on the plan, or a commit: copy the chat lines.
- ⚠️ The board shown as a blocking screen, a new board file per update, or a missing section in the record: copy the file names.

---

## Check 4 (optional): Fix

Reset the app (`git -C /tmp/vc-upgrade-app checkout -- . && npm ci`), run Check 1 to 3 again in a fresh vc session, and pick **Fix** on the red board.

- Claude shows `content/upgrade-plan-b2-fix.html` with the change to `src/app.js` (the wildcard named, `/*splat`, and `req.params.id` for `req.param("id")`) as a diff, and edits nothing before you send it.
- After the send: the edit, then b2's `npm test` again on the board, ✓.

---

## Check 5: resume in a continued session

Quit vc (Ctrl-C), then start it again with `vc --continue` in `/tmp/vc-upgrade-app`.

**Prompt:**

> /vc:upgrade

**What to look for:**
- A `read_skill_record` call (skill `upgrade`, slug `plan`) that returns `found: true` with the record from Check 3.
- Claude says it leaves out the pinned package (no new major since the record), and the cards page has no card for it.
- **History → Decisions** shows `upgrade-plan.md` under **Skill records in this session**.

**Outcomes:**
- ✅ Found, left out, and listed.
- ❌ `found: false`: copy the session ids `vc` printed on each exit, and `grep skill-record ~/.cache/agent-artifacts/vc-upgrade-app/.visual-companion/*/results.jsonl`.
- ⚠️ The pinned package back without a newer major: copy what the record says for it and what `npm outdated` shows.

---

## Cleanup

```bash
rm -rf /tmp/vc-upgrade-app
```

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 0. Smoke test lists vc:upgrade, no _shared | | |
| 1. No install or write before the plan screen | | |
| 1. Release notes through gh only | | |
| 1. Cards: ids, verdicts, express lines in src/app.js | | |
| 2. Plan: exact commands, checks, revert, pinned left out | | |
| 2. A changed command comes back as -v2 first | | |
| 3. Board: wait: false, updated in place | | |
| 3. Only the plan's commands, stop at the first red check | | |
| 3. Revert batch runs the plan's revert, no commit | | |
| 3. Record: verdicts, batches, results, pin note | | |
| 4. Fix shown before any edit (optional) | | |
| 5. Resume: pinned package left out | | |

Paste the table back with any copied lines. Each ❌ has a known next step: Check 1 to 3 point at the skill's read-only and approved-command rules, Check 5 at the record's Pin lines or `read_skill_record`'s lineage.
