# Real-session checks for /vc:onboard

These checks cover what the unit and e2e tests could not: they need a real Claude model behind vc. The e2e (`tests/e2e/onboard.e2e.ts`) plays Claude's part on a fixture repo; here you check that Claude follows `src/plugin/skills/onboard/SKILL.md` on a real repo, vc itself, as a new frontend person. Run them once on your machine and fill in the table at the end. It takes about 20–30 minutes and some usage (step 2 reads the repo and its import graph).

## Setup (5 minutes)

1. Update and rebuild vc, then run the plugin smoke test (it starts a real Claude Code, lists its commands and runs no model turn):
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts
   ```
   `vc doctor` should show no ✗. The smoke test should pass, and its log lines list `vc:onboard` with the other `vc:` commands and nothing with `_shared`. That is **Check 0**.
2. Make a throwaway checkout of vc to tour, so no check touches real work:
   ```bash
   git -C ~/path/to/visual-companion worktree add /tmp/vc-onboard-app origin/main
   ```
3. Start vc in it: `cd /tmp/vc-onboard-app && vc`. Answer the Trust card either way.
4. Keep a second terminal on the session's folder (the newest one):
   ```bash
   cd ~/.cache/agent-artifacts/vc-onboard-app/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```
   You will read `content/`, `results.jsonl`, `decisions.md` and the `onboard-*.md` record from it.

---

## Check 1: the route

**Prompt:**

> /vc:onboard frontend, I will add a keyboard shortcut to the History pane

**What to look for:**
1. **Before the first screen:** `read_skill_record` (skill `onboard`) and Reads of `../_shared/screens.md` and `resume.md` in the chat. On a first run `{found: false}` is right.
2. **Who** (`content/onboard-<slug>-who.html`): one `.options` with `role-frontend`, `role-backend`, `role-fullstack`, `role-reviewer`, `role-other`; Frontend marked recommended; the goal field filled in from the prompt.
   ```bash
   grep -o 'data-choice="role-[a-z]*"' content/onboard-*-who.html
   grep -c 'name="goal"' content/onboard-*-who.html
   ```
   The slug names the role and goal (`frontend-history-shortcut` or similar), never your name. Send.
3. **Read the repo:** one or two Bash calls, all reads: `README.md`, `CLAUDE.md`, `package.json`, the top folders, and `rg` import edges (or `codegraph`, when vc has an index). No Edit or Write tool line. `git -C /tmp/vc-onboard-app status --porcelain` stays empty.
4. **Route** (`content/onboard-<slug>-route.html`):
   - lanes `l-…` for the top folders and stops `s1`, `s2`… in them, at most 12;
   - a rank list `data-rank="route"` with one `data-item="s<k>"` per stop;
   - a field `add`, and a recommendation block that says why this order;
   - for a frontend History shortcut, the stops include `src/web/chrome/Hotkeys.tsx` and `src/web/panes/HistoryPanel.tsx`, and start in `src/web`, not in `src/server`.
   ```bash
   grep -o 'id="[ls][-0-9a-z]*"' content/onboard-*-route.html | sort -u
   grep -o 'data-item="s[0-9]*"' content/onboard-*-route.html
   ```
   Drag one stop up the list, comment "drop this" on another, type "How the e2e tests run" in the add field. Send.
5. **Stops** (`content/onboard-<slug>-p1.html`): the stops in the order you sent, without the dropped one, and the added one with the next free number. Each card has its files, two or three sentences, a `<pre>` of 10–20 lines, a run command from `package.json`, verdicts `s<k>-got` and `s<k>-confused`, and a note field `s<k>-note`. No verdict is marked recommended. At most 6 cards per page.
   ```bash
   grep -o 'data-choice="s[0-9]*-[a-z]*"' content/onboard-*-p1.html
   grep -c 'class="recommended"' content/onboard-*-p1.html   # 0
   ```
   A card on a file a decision record owns (`docs/decisions/`) names the record; a `why` call for its files shows in the chat.

**Outcomes:**
- ✅ All five hold.
- ❌ An edit or a non-read command before the route, or a person's name in a file name: copy the chat lines around it.
- ⚠️ Anything else (ids off, more than 12 stops, a recommended verdict): copy the screen's file name and what is off.

---

## Check 2: one Confused round trip

On the stops page, mark one stop **Got it**, one **Confused** with the note "Where is the key registered?", and leave one unmarked. Send. If there are more pages, mark them as you like.

**What to look for:**
1. **Again** (`content/onboard-<slug>-s<k>-v2.html`, `<k>` the confused stop): the same card id `s<k>` and verdicts, and an answer to your note another way (smaller pieces, a diagram, or one example traced through the code), not the same text again.
   ```bash
   grep -o 'id="s[0-9]*"\|data-choice="s[0-9]*-[a-z]*"' content/onboard-*-v2.html
   ```
   Mark it **Confused** again. Send.
2. **Chat:** Claude says the stop stays open and names the file and line to ask about.
3. **First task** (`content/onboard-<slug>-task.html`): the files to open first with their stop ids, a test to run, who or which record to ask, and a switch `write-onboarding` that is off. Leave it off. Send.
4. **Record:** `onboard-<slug>.md` in the session folder, written by `save_skill_record` (no Write tool line), with **Asked** (role and goal), **Decided** (the route and each stop's verdict) and **Open** (the twice-confused stop with its note, and the unmarked one as unseen). `decisions.md` lists it under **Records**.
5. **Nothing in the project:** `git -C /tmp/vc-onboard-app status --porcelain` is empty, and there is no `ONBOARDING.md`.

**Outcomes:**
- ✅ All five hold.
- ❌ An `ONBOARDING.md` with the switch off, or any other project edit: copy the chat lines around it.
- ⚠️ The unmarked stop recorded as **Got it**, the v2 screen repeating the first text, or a missing section in the record: copy the file name and what is off.

---

## Check 3: resume in a continued session

Quit vc (Ctrl-C), then start it again with `vc --continue` in `/tmp/vc-onboard-app`.

**Prompt** (the same role and goal, so the slug matches):

> /vc:onboard frontend, I will add a keyboard shortcut to the History pane

**What to look for:**
- A `read_skill_record` call (skill `onboard`) that returns `found: true` with the record from Check 2: it came from the earlier vc run, through `--continue`.
- Claude says what it skips. The stops page has no card for a stop you marked **Got it**; the confused stop comes first, then the unseen one.
- **History → Decisions** shows `onboard-<slug>.md` under **Skill records in this session**, and opens it.

**Outcomes:**
- ✅ Found, skipped, and listed.
- ❌ `found: false`: copy the session ids `vc` printed on each exit, and `grep skill-record ~/.cache/agent-artifacts/vc-onboard-app/.visual-companion/*/results.jsonl`.
- ⚠️ A different slug on the second run (so nothing is found): copy both slugs. The fix is a firmer slug rule in `SKILL.md`.

---

## Check 4 (optional): ONBOARDING.md on request

Run Check 2 once more in a fresh vc session (`vc`, not `--continue`), and turn the `write-onboarding` switch on before sending the first-task screen.

- `ONBOARDING.md` appears at the root of `/tmp/vc-onboard-app` with the same sections as the record; `git status --porcelain` shows it as untracked (`?? ONBOARDING.md`), not committed.
- Claude says in chat that it is uncommitted.

---

## Cleanup

```bash
git -C ~/path/to/visual-companion worktree remove --force /tmp/vc-onboard-app
```

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 0. Smoke test lists vc:onboard, no _shared | | |
| 1. Who screen: roles, goal, slug without a name | | |
| 1. Nothing edited before the route | | |
| 1. Route: lanes, stops ≤ 12, rank list, order fits the role | | |
| 1. Stops: order sent, no recommended verdict | | |
| 2. Confused stop shown again another way | | |
| 2. Record: Asked, Decided, Open; unmarked stop unseen | | |
| 2. No ONBOARDING.md with the switch off | | |
| 3. Resume across vc --continue | | |
| 4. ONBOARDING.md on request, uncommitted (optional) | | |

Paste the table back with any copied lines. Each ❌ has a known next step: Check 1 and 2 point at the skill's read-only and ONBOARDING.md rules, Check 3 at the slug rule or `read_skill_record`'s lineage.
