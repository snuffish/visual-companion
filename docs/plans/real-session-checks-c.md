# Real-session checks for phase C

These checks follow on from [real-session-checks-d4-d7.md](real-session-checks-d4-d7.md), which covers checks 1–4. Unit and e2e tests could not cover these either, because they need a real Claude model behind vc. Run them once on your machine, after that script or on their own, and note the result of each in the table at the end. They take about 10 minutes.

E1 (shared skill parts, `/vc:debug`, skill records) has its own script: [real-session-checks-e1.md](real-session-checks-e1.md).

## Setup (5 minutes)

1. Update and rebuild vc, as in the D4–D7 script:
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   ```
2. A throwaway clone of vc itself, because its decision record `0002` (topic `contract-chip`) is active and owns files there:
   ```bash
   git clone -q ~/path/to/visual-companion /tmp/vc-c-check && cd /tmp/vc-c-check && vc
   ```
3. A second terminal on the session's folder, as in the D4–D7 script (`~/.cache/agent-artifacts/<repo>/.visual-companion/<newest>`).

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

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 5. Active decisions in the prompt | | |
| 6. Note on an owned file, edit not blocked | | |

Paste this table back to me, with the D4–D7 and E1 tables if you ran those too, and any copied errors. Each ❌ has a known next step:
- Check 5: the records index in the system prompt.
- Check 6: the PreToolUse hook's `additionalContext`.
