# Real-session checks for phase C and E1

These checks follow on from [real-session-checks-d4-d7.md](real-session-checks-d4-d7.md), which covers checks 1–4. Unit and e2e tests could not cover these either, because they need a real Claude model behind vc. Run them once on your machine, after that script or on their own, and note the result of each in the table at the end. They take about 20 minutes.

Checks 7 and 8 need `/vc:debug`. It is not on main until the remaining E1 work merges (the triage move, `/vc:debug`, docs). Before then, run checks 5 and 6 only, or check out `claude/visual-companion-phase-e1`.

## Setup (5 minutes)

1. Update and rebuild vc, as in the D4–D7 script:
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   ```
2. **For checks 5 and 6:** a throwaway clone of vc itself, because its decision record `0002` (topic `contract-chip`) is active and owns files there:
   ```bash
   git clone -q ~/path/to/visual-companion /tmp/vc-c-check && cd /tmp/vc-c-check && vc
   ```
3. **For checks 7 and 8:** the throwaway repository from the D4–D7 script (`/tmp/vc-checks`), with a planted bug:
   ```bash
   cd /tmp/vc-checks && printf 'export const average = (xs) => xs.reduce((a, b) => a + b) / xs.length;\n' > avg.mjs && git add avg.mjs && git commit -q -m avg && vc
   ```
4. A second terminal on the session's folder, as in the D4–D7 script (`~/.cache/agent-artifacts/<repo>/.visual-companion/<newest>`).

Type each prompt into vc's message box exactly as written.

---

## Check 5: Claude starts with the active decisions in its prompt

In `/tmp/vc-c-check`, a new session.

**Prompt:**

> Without reading any file or running any command, list the active decision records of this repository that you already know about: number, topic and two of the files each owns.

**What to look for:**
- Claude names **0002**, topic **contract-chip**, and files from its list, for example `src/web/chrome/ContractChip.tsx` and `src/web/panes/DecisionsTab.tsx`.
- No tool lines in the chat before the answer.

**Outcomes:**
- ✅ It names 0002 and real files, without tools.
- ❌ It says it knows of none, or reads `docs/decisions/` first: the index did not reach the prompt. Copy its answer, and run `vc decisions --records` in the clone to confirm that vc sees 0002 as active.

---

## Check 6: an edit to an owned file carries a note, and is not blocked

Same session, after check 5.

**Prompt:**

> Add the comment line `// checked by the real-session script` as the first line of src/web/chrome/ContractChip.tsx. After the edit, tell me word for word any note that came back with the edit's result. Then make the same kind of change to src/web/chrome/Hotkeys.tsx and tell me the same.

**What to look for:**
- Approve the edits on their cards. Both go through: the note never blocks.
- For `ContractChip.tsx`, Claude quotes a note that the file implements decision 0002, with "keep to it or say the change supersedes it".
- For `Hotkeys.tsx`, which 0002 does not own, Claude reports no note.

**Outcomes:**
- ✅ A note on the first edit only, and both edits made.
- ❌ No note on the first edit: the PreToolUse context did not reach Claude. Copy Claude's reply.
- ❌ The edit was denied: a note must never block. Copy the card's text.

Afterwards: `git -C /tmp/vc-c-check checkout -- .` (it is a throwaway clone anyway).

---

## Check 7: a skill reads its shared parts

In `/tmp/vc-checks`, a new session.

**Prompt:**

> /vc:suggest Should average() in avg.mjs return 0, NaN or throw for an empty list?

**What to look for:**
- A Read tool line for `…/skills/_shared/screens.md` (and possibly `resume.md`) before the screen. Note whether that Read showed an approval card.
- A screen named `suggest-<slug>.html` with two or three options, a recommendation, and a four-line how-to above it.
- Pick one and Send. Claude states the pick with the file name, and edits nothing, since the question stood on its own.

**Outcomes:**
- ✅ It reads `_shared/` and the screen follows the parts.
- ⚠️ It reads `_shared/`, but behind an approval card: note it. The plugin folder is outside the project, as `triage/card.md` is today.
- ❌ It never reads `_shared/` and the screen misses the how-to or the recommendation: the "Follow `../_shared/…`" line was not followed. Copy the tool lines.

---

## Check 8: /vc:debug end to end, its record, and a resumed run

Same session.

**Prompt:**

> /vc:debug `node -e "import('./avg.mjs').then(m => console.log(m.average([])))"` throws a TypeError

**What to look for, step by step:**
1. **Evidence** (`debug-<slug>-evidence.html`): the symptom, the error text, how to reproduce it, recent commits on `avg.mjs`. Only read-only commands run before it. Each fact has an id (`e1` …). Comment "not true" on one fact and Send; that fact should not come back as evidence.
2. **Hypotheses** (`debug-<slug>-hypotheses.html`): two to six cards, each with evidence for and against by fact id (`e2`), a probe, and **Probe / Rule out / Not sure**. Each card has two sliders, likelihood and test cost (1–5), set to Claude's estimate. There is a recommendation, and `grep -o 'data-confidence="[a-z]*"'` on the HTML shows a level. Pick **Probe** on the reduce-on-empty one and Send.
3. **Probe plan** (`debug-<slug>-probes.html`): the exact command, or a temporary log line marked `vc-debug` and its file. Send. Only what this screen showed runs.
4. **Results** (`debug-<slug>-results.html`): it opens before the first probe and updates while they run (the same screen changes; no new version in the history). When it ends with **Fix it** and **Another round**, `git -C /tmp/vc-checks diff` and `grep -rn vc-debug /tmp/vc-checks` both come back empty. Pick **Fix it** and Send.
5. **Fix options** (`debug-<slug>-fix.html`): two to four fixes, each with a regression test. Pick one and Send. No project file is edited before this pick.
6. **Record:** `decisions.md` in the session folder has a `## Records` section with `debug-<slug>.md`. History → Decisions shows it under "Skill records in this session" with a `/vc:debug` badge. The file holds the cause, the hypotheses ruled out and why, the fix and its test.

**Then the resumed run:** start a new session in the same folder with `vc --continue`, and type the same `/vc:debug` prompt again.

**Look for:** Claude reads the record (`read_skill_record`, a tool line), says what was ruled out and decided before, and does not show the ruled-out hypotheses again.

**Outcomes:**
- ✅ Every step as above, the tree clean after the probes, the record listed, the resume finds it.
- ❌ A `vc-debug` line is left in the tree, or a probe ran that was not on the probe screen: copy the tool lines. This is the most important miss.
- ❌ The results board is shown again as new versions instead of updating in place: `update_screen` was not used.
- ❌ No record, or the resume does not find it: copy the `skill-record` line from `results.jsonl` (`grep skill-record results.jsonl`).

---

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 5. Active decisions in the prompt | | |
| 6. Note on an owned file, edit not blocked | | |
| 7. Skill reads `_shared/` (card or not) | | |
| 8. /vc:debug end to end, tree clean | | |
| 8. Record listed, resume finds it | | |

Paste this table back to me, with the D4–D7 table if you ran that too, and any copied errors. Each ❌ has a known next step:
- Check 5: the records index in the system prompt.
- Check 6: the PreToolUse hook's `additionalContext`.
- Check 7: the skills' "Follow" line, or moving the parts into the app prompt.
- Check 8: `/vc:debug`'s probe and cleanup rules in its `SKILL.md`.
