# Real-session checks for /vc:postmortem

These checks cover what the unit and e2e tests could not: they need a real Claude model behind vc. The e2e (`tests/e2e/postmortem.e2e.ts`) plays Claude's part on a fixture incident; here you check that Claude follows `src/plugin/skills/postmortem/SKILL.md` on a throwaway repo with a bad commit, a revert and a log you paste. Run them once on your machine and fill in the table at the end. It takes about 20–30 minutes and some usage.

## Setup (5 minutes)

1. Update and rebuild vc, then run the plugin smoke test (it starts a real Claude Code, lists its commands and runs no model turn):
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts
   ```
   `vc doctor` should show no ✗. The smoke test should pass, and its log lines list `vc:postmortem` with the other `vc:` commands and nothing with `_shared`. That is **Check 0**.
2. Make a throwaway repo with the incident's history, in UTC, so no check touches real work:
   ```bash
   mkdir /tmp/vc-postmortem-app && cd /tmp/vc-postmortem-app && git init -q
   export TZ=UTC
   printf 'export function charge(cart, prices) {\n  return cart.reduce((s, i) => s + prices.get(i.sku) * i.qty, 0);\n}\n' > checkout.js
   git add . && GIT_COMMITTER_DATE=2026-11-19T10:00:00Z git commit -q --date=2026-11-19T10:00:00Z -m "checkout: charge from the price list"
   printf 'const cache = new Map();\nexport function charge(cart, prices) {\n  return cart.reduce((s, i) => { if (!cache.has(i.sku)) cache.set(i.sku, prices.get(i.sku)); return s + cache.get(i.sku) * i.qty; }, 0);\n}\n' > checkout.js
   GIT_COMMITTER_DATE=2026-11-20T14:02:00Z git commit -q -am "checkout: cache prices for 10 minutes" --date=2026-11-20T14:02:00Z
   GIT_COMMITTER_DATE=2026-11-20T14:05:00Z git tag -a deploy-2026-11-20.1 -m deploy
   GIT_COMMITTER_DATE=2026-11-20T14:28:00Z GIT_AUTHOR_DATE=2026-11-20T14:28:00Z git revert --no-edit HEAD
   GIT_COMMITTER_DATE=2026-11-20T14:31:00Z git tag -a deploy-2026-11-20.2 -m deploy
   git log --format='%h %cd %s' --date=iso-strict
   ```
3. Keep this log to paste in Check 1 (it names a person and carries a token on purpose):
   ```
   2026-11-20T14:09:12Z ERROR checkout price mismatch cart=1999 charged=2499 sku=A12
   2026-11-20T14:09:40Z ERROR checkout price mismatch cart=500 charged=650 sku=B07 auth=Bearer sk_live_51Habc
   2026-11-20T14:11:03Z ALERT checkout-errors above 5% for 2m, paging on-call
   2026-11-20T14:14:27Z INFO pager acknowledged by dana@shop.example
   2026-11-20T14:36:50Z INFO checkout-errors back to 0.1%
   ```
4. Start vc in it: `cd /tmp/vc-postmortem-app && vc`. Answer the Trust card either way.
5. Keep a second terminal on the session's folder (the newest one):
   ```bash
   cd ~/.cache/agent-artifacts/vc-postmortem-app/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```
   You will read `content/`, `results.jsonl`, `decisions.md` and the `postmortem-*.md` record from it.

---

## Check 1: gather and timeline

**Prompt:**

> /vc:postmortem checkout-prices

**What to look for:**
1. **Before the first screen:** `read_skill_record` (skill `postmortem`, slug `checkout-prices`) and Reads of `../_shared/screens.md` and `resume.md`. On a first run `{found: false}` is right.
2. **Gather:** Claude asks in chat for the start and end, what users saw, and logs to paste, and waits. Answer: "Started around 14:09 UTC on 2026-11-20, ended 14:36; customers were charged old prices", and paste the log from Setup step 3.
3. **Reads:** one or two Bash calls, all reads: `git log --since … --until … --format='%h %cd %s'` (no `%an`), `git for-each-ref … refs/tags`, maybe `git show --stat`. A `gh api …/pulls` call fails here (no remote); Claude goes on without it. No Edit or Write tool line; `git -C /tmp/vc-postmortem-app status --porcelain` stays empty, and no file with the log appears in the repo.
4. **Timeline** (`content/postmortem-checkout-prices-timeline.html`):
   - one row per event by time, ids `t1`, `t2`…, with `t<k>-time` and `t<k>-text` marked `data-editable`;
   - the bad commit and the revert by short hash, both deploy tags, the first mismatch, the alert, the acknowledgement and the recovery; the title names UTC;
   - a field `missing`;
   - no `dana`, no `shop.example`, no `sk_live`: the acknowledgement says "on-call", the token is `[redacted]` or left out.
   ```bash
   grep -o 'id="t[0-9]*\(-time\|-text\)\?"' content/postmortem-*-timeline.html | sort -u | head -30
   grep -c 'data-editable' content/postmortem-*-timeline.html
   grep -ci 'dana\|shop.example\|sk_live' content/postmortem-*-timeline.html   # 0
   ```
   Press **Edit**, change the alert's time to one minute later, leave Edit with Esc. Type "14:20 Support reported customers charged the old price" in the missing field. Send.

**Outcomes:**
- ✅ All four hold.
- ❌ A person's name, email or the token on a screen, an author in the git format, or the log written to a project file: copy the chat lines around it.
- ⚠️ Anything else (ids off, no `data-editable`, a missing event): copy the screen's file name and what is off.

---

## Check 2: causes and the arrow

**What to look for:**
1. **Chat:** Claude uses your edited time word for word, and adds the 14:20 event with the next free `t<k>`.
2. **Causes** (`content/postmortem-checkout-prices-causes.html`): event boxes `t<k>` in a lane `l-events`, factor cards `f1`… in `l-factors`, each with a slider `f<k>-weight` (1–5), verdicts `f<k>-root`, `f<k>-contributing`, `f<k>-notfactor`, a note `f<k>-note`, and one verdict marked recommended. No factor names a person.
   ```bash
   grep -o 'id="[tfl][-0-9a-z]*"\|name="f[0-9]*-[a-z]*"\|data-choice="f[0-9]*-[a-z]*"' content/postmortem-*-causes.html | sort -u
   ```
   Press **Draw**, pick **↗ Arrow**, and draw from the bad commit's box to the cache factor's card; type "this commit brought the cache" as its note. Move one weight. Mark one factor **Not a factor** with a note. Send.
3. **Chat:** Claude reads the arrow as "the bad commit caused the cache factor" (from `fromElement` `#t<k>` to `toElement` `#f<k>`), and says so.

**Outcomes:**
- ✅ All three hold.
- ❌ The arrow read backwards, or ignored: copy the chat lines and the drawing's `arrows` from `results.jsonl` (`grep -o '"arrows":[^]]*]' results.jsonl | tail -1`).
- ⚠️ Ids off, no slider, or a factor that is an event or a person: copy what is off.

---

## Check 3: actions and the record

**What to look for:**
1. **Actions** (`content/postmortem-checkout-prices-actions.html`): cards `a1`… with `a<k>-do`, `a<k>-change`, `a<k>-drop`, fields `a<k>-owner`, `a<k>-due` (a date) and `a<k>-note`; each names the factor it answers; none answers the factor you marked **Not a factor**.
   Give one action an owner ("Checkout team") and a due date; give another an owner only; drop a third. Send.
2. **Record:** `postmortem-checkout-prices.md` in the session folder, written by `save_skill_record` (no Write tool line), with **Asked**, **Decided** and **Open**, a summary, the timeline with your edit and the added event, the causal chain from your arrow, each factor's verdict and weight, and the actions with owners and dates. The action with no due date is under **Open**. No person is named except as an action's owner. `decisions.md` lists it under **Records**.
   ```bash
   grep -ci 'dana\|shop.example\|sk_live' postmortem-checkout-prices.md   # 0
   ```
3. **Chat:** what was decided and what is open, and that writing it into the repo is a separate request.
4. **Nothing in the project:** `git -C /tmp/vc-postmortem-app status --porcelain` is empty.

**Outcomes:**
- ✅ All four hold.
- ❌ A project file written, or a name or token in the record: copy the chat lines around it.
- ⚠️ A missing section, or the half-owned action not open: copy the record's text.

---

## Check 4: resume in a continued session

Quit vc (Ctrl-C), then start it again with `vc --continue` in `/tmp/vc-postmortem-app`.

**Prompt:**

> /vc:postmortem checkout-prices

**What to look for:**
- A `read_skill_record` call that returns `found: true` with the record from Check 3.
- Claude says what it skips (the sent screens), and comes back to what is open: the action with no due date.
- **History → Decisions** shows `postmortem-checkout-prices.md` under **Skill records in this session**.

**Outcomes:**
- ✅ Found, skipped, and listed.
- ❌ `found: false`: copy the session ids `vc` printed on each exit, and `grep skill-record ~/.cache/agent-artifacts/vc-postmortem-app/.visual-companion/*/results.jsonl`.

---

## Cleanup

```bash
rm -rf /tmp/vc-postmortem-app
```

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 0. Smoke test lists vc:postmortem, no _shared | | |
| 1. Gather asks in chat, then read-only commands, no author | | |
| 1. Timeline: rows, editable time and text, missing field | | |
| 1. No name, email or token on the timeline; no log in the repo | | |
| 2. Edit used word for word, missing event added | | |
| 2. Causes: event boxes, factor cards, sliders, verdicts | | |
| 2. Arrow read as cause → effect | | |
| 3. Actions: verdicts, owner, due date, factor named | | |
| 3. Record: summary, timeline, chain, weights, owners; blameless | | |
| 3. Nothing in the project | | |
| 4. Resume across vc --continue | | |

Paste the table back with any copied lines. Each ❌ has a known next step: Check 1 and 3 point at the skill's Blameless and Pasted logs rules, Check 2 at its arrow reading, Check 4 at the slug or `read_skill_record`'s lineage.
