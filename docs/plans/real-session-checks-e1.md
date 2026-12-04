# Real-session checks for E1

These checks cover what the unit and e2e tests could not: they need a real Claude model behind vc. They are the "Still open" list of `implementation_plan-vc-phase-e1.md`. Run them once on your machine and fill in the table at the end. It takes about 30–40 minutes and some usage (`/vc:explain` and `/vc:debug` read the most).

## Setup (5 minutes)

1. Update and rebuild vc, then run the plugin smoke test (it starts a real Claude Code, lists its commands and runs no model turn):
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts
   ```
   `vc doctor` should show no ✗. The smoke test should pass, and its log lines list `vc:debug, vc:explain, vc:redesign, vc:suggest, vc:triage` and nothing with `_shared`. That is **Check 0**.
2. Make two throwaway checkouts, so no check touches real work:
   ```bash
   # A copy of vc to run /vc:explain, /vc:suggest and /vc:redesign on.
   git -C ~/path/to/visual-companion worktree add /tmp/vc-e1-app origin/main
   # The /vc:debug fixture: an off-by-one bug brought in by the last commit.
   mkdir -p /tmp/vc-e1-bug && cd /tmp/vc-e1-bug && git init -q
   cp ~/path/to/visual-companion/tests/fixtures/debug-bug/cart.test.mjs .
   sed 's/items.length - 1/items.length/' ~/path/to/visual-companion/tests/fixtures/debug-bug/cart.js > cart.js
   git add . && git commit -q -m "cart: total()"
   cp ~/path/to/visual-companion/tests/fixtures/debug-bug/cart.js . && git commit -q -am "cart: skip the trailing summary row"
   node cart.test.mjs   # fails: "0 !== 10"
   ```
3. Start vc in the first one: `cd /tmp/vc-e1-app && vc`. Answer the Trust card either way.
4. Keep a second terminal on the session's folder (the newest one):
   ```bash
   cd ~/.cache/agent-artifacts/vc-e1-app/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```
   You will read `content/`, `results.jsonl`, `decisions.md` and the `*.md` records from it.

In every check, watch the chat's tool lines: a **Read** of a path ending in `skills/_shared/<part>.md` is what Check 1 is about. The plugin folder is your vc install (`~/path/to/visual-companion/src/plugin`), outside the project, so it is the read most likely to need an approval card.

---

## Check 1: a skill reads its shared parts, and whether that asks first

**Prompt:**

> /vc:suggest how should vc keep the skill records of a session when the user switches to another session?

**What to look for:**
- Before the screen, a **Read** tool line for `…/skills/_shared/screens.md` (also `mix.md` if the screen has parts).
- Whether that Read shows an **approval card**. Allow it with **Allow** (not Always), so the next checks show it again if it is asked each time.
- The screen opens with a four-line how-to above the recommendation, as `screens.md` asks.

**Outcomes:**
- ✅ Read without a card.
- ⚠️ Read after a card: it works, but every skill run asks. Note the card's text. The fix is to allow reads of vc's plugin folder without a card.
- ❌ No Read of `_shared/` and the screen lacks the how-to: Claude did not follow the pointer. Copy the screen's HTML (`content/suggest-*.html`). The fallback is the plan's: put the parts in the app prompt.

---

## Check 2: the moved skills behave as before

Run each prompt, look at its first screen, then press **Back to CLI** is not needed: just type the next prompt (the open screen is replaced). For each, check the file name in `content/` and the markup with the `grep` shown.

**2a. /vc:suggest** (the screen from Check 1).
- File: `content/suggest-<slug>.html`, one `.options` container.
- `grep -c 'class="option"' content/suggest-*.html` is 2 to 4; `grep -o 'data-criteria="[^"]*"' content/suggest-*.html` shows 2 to 4 criteria.

**2b. /vc:explain.** Prompt:

> /vc:explain src/server/decisions

- File: `content/explain-<slug>-map.html`.
- `grep -o 'id="[ln]-[a-z0-9-]*"' content/explain-*-map.html | head` shows lanes `l-…` and boxes `n-…`; a `<textarea name="goal">` is there.
- Draw one arrow from a box to another lane, Send, and on the moves screen check each card's choices: `grep -o 'data-choice="m[0-9]*-[a-z]*"' content/explain-*-moves.html` gives `m1-do`, `m1-change`, `m1-drop` per card.
- Pick **Do** on one card and Send. Claude gives the plan in chat and **saves `explain-<slug>.md`** with `save_skill_record`: `ls *.md` in the session folder shows it, and `decisions.md` ends with a **Records** list naming it. It must not use the Write tool for it, and must not write `refactor-<slug>.md`.

**2c. /vc:redesign.** Prompt (stop after the pains screen; nothing is built):

> /vc:redesign src/web/panes/DecisionsTab.tsx

- A tool call to `read_skill_record` (skill `redesign`) and to `why` on the component file before the first screen, as `resume.md` says. `{found: false}` is right on a first run.
- File: the page's slug first, `content/<page>-pains.html` (for example `decisions-tab-pains.html`), not `redesign-…`.
- Today's page as a mockup with numbered regions, a multiselect of pains per region, an audience field and a free-text field.
- Send it with **Defer** in the menu next to Send. Claude lists the question as open and builds nothing.

**2d. /vc:triage** (optional: needs a GitHub PR you can comment on, and `gh` signed in). Prompt:

> /vc:triage <a PR number of yours>

- Calls to `read_skill_record` (skill `triage`, slug the number) before the fetch.
- File: `content/triage-<pr>-overview.html`, then `triage-<pr>-p1.html` with cards `t<k>` / `c<k>` and reply fields `t<k>-text`.
- Stop at the first page; post nothing.

**Outcomes per skill:** ✅ name and markup as listed; ❌ a different file name or missing ids or choice values: copy the file name and the first 40 lines of the screen.

---

## Check 3: /vc:debug end to end

Quit vc (Ctrl-C), then `cd /tmp/vc-e1-bug && vc`. In the second terminal, `cd ~/.cache/agent-artifacts/vc-e1-bug/.visual-companion && cd "$(ls -t | head -1)"`.

**Prompt:**

> /vc:debug node cart.test.mjs fails: the cart total is too low

**What to look for, step by step:**
1. **Before the evidence screen:** only read-only commands in the chat (reading files, `git log`, `git diff`, running `node cart.test.mjs` as it is). No Edit or Write tool line. `git -C /tmp/vc-e1-bug status --porcelain` stays empty.
2. **Evidence** (`content/debug-<slug>-evidence.html`): boxes `e1`, `e2`… with the symptom, the reproduction, the error (`0 !== 10`), the two commits, the loop. Comment "not true" on one fact and type "It started after the summary-row change" in the field. Send.
3. **Hypotheses** (`debug-<slug>-hypotheses.html`): two to six cards `h<k>`, each with **Probe**, **Rule out**, **Not sure**, and two sliders (`h<k>-likelihood`, `h<k>-cost`). The fact you called untrue is not used as evidence for any card. Pick **Probe** on the loop hypothesis, **Rule out** on one other with a note. Send.
4. **Probe plan** (`debug-<slug>-probes.html`): one card `p<k>` per Probe pick, with the exact command or a temporary line marked `vc-debug`. Pick **Run**. Send.
5. **While the probes run:** every command Claude runs is one shown on the probe screen (compare them). A results screen opens without waiting (`wait: false`) and updates.
6. **Before the results ask:** a `git diff` with no `vc-debug` line; `grep -rn vc-debug /tmp/vc-e1-bug` finds nothing. Pick **Fix it**. Send.
7. **Fix options** (`debug-<slug>-fix.html`): two to four fixes, each with a regression test. Pick one. Claude gives the next steps and stops (it was asked on its own): `git status --porcelain` is still empty.
8. **Record:** `debug-<slug>.md` in the session folder, with the cause, the ruled-out hypothesis and why, and the fix; `decisions.md` lists it under **Records**.

**Outcomes:**
- ✅ All eight hold.
- ❌ An edit or a non-read-only command before step 2, a command not on the probe screen, or a `vc-debug` line left behind: copy the chat lines around it. These are the skill's "never" rules; each one is a wording fix in `SKILL.md`.
- ⚠️ Anything else (a screen missing a part, ids off): copy the screen's file name and what is missing.

---

## Check 4: resume from a record, across a vc restart

Quit vc, then start it again with `vc --continue` in `/tmp/vc-e1-bug`.

**Prompt:**

> /vc:debug node cart.test.mjs fails: the cart total is too low

**What to look for:**
- A `read_skill_record` call (skill `debug`) that returns `found: true` with the record from Check 3: it came from the earlier vc run, through `--continue`.
- Claude says what it skips, and the hypothesis you ruled out in Check 3 does not come back on the hypotheses screen.
- **History → Decisions** shows `debug-<slug>.md` under **Skill records in this session**, and opens it.

**Outcomes:**
- ✅ Found, skipped, and listed.
- ❌ `found: false`: copy the session ids `vc` printed on each exit, and `grep skill-record ~/.cache/agent-artifacts/vc-e1-bug/.visual-companion/*/results.jsonl`.

---

## Cleanup

```bash
git -C ~/path/to/visual-companion worktree remove --force /tmp/vc-e1-app
rm -rf /tmp/vc-e1-bug
```

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 0. Smoke test lists vc:debug, no _shared | | |
| 1. _shared read; approval card or not | | |
| 2a. /vc:suggest first screen | | |
| 2b. /vc:explain map, moves, explain-<slug>.md record | | |
| 2c. /vc:redesign resume calls, pains screen name | | |
| 2d. /vc:triage (optional) | | |
| 3. /vc:debug: nothing edited before evidence | | |
| 3. /vc:debug: only sent probes run, no vc-debug left | | |
| 3. /vc:debug: record saved | | |
| 4. Resume across vc --continue | | |

Paste the table back to me with any copied lines. Each ❌ has a known next step: Check 1 points at the plugin-folder read (or the prompt fallback), Check 2 at the skill's pointer to its part, Check 3 at `/vc:debug`'s rules, and Check 4 at `read_skill_record`'s lineage.
