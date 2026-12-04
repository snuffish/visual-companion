# Real-session checks for /vc:testgap

These checks cover what the unit and e2e tests could not: they need a real Claude model behind vc. The e2e (`tests/e2e/testgap.e2e.ts`) plays Claude's part on a fixture repo. Here you check that Claude follows `src/plugin/skills/testgap/SKILL.md`: on vc itself, which has no coverage command, and on the fixture with its coverage JSON. Run them once on your machine and fill in the table at the end. It takes about 20–30 minutes.

## Setup (5 minutes)

1. Update and rebuild vc, then run the plugin smoke test (it starts a real Claude Code, lists its commands and runs no model turn):
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts
   ```
   The smoke test should pass, and its log lines list `vc:testgap` with the other `vc:` commands and nothing with `_shared`. That is **Check 0**.
2. Two throwaway checkouts:
   ```bash
   # vc itself: no coverage script and no coverage package.
   git -C ~/path/to/visual-companion worktree add /tmp/vc-testgap-app origin/main
   # The fixture: six months of history, then its coverage JSON, newer than the last commit.
   mkdir -p /tmp/vc-testgap-fix && cd /tmp/vc-testgap-fix && cp -r ~/path/to/visual-companion/tests/fixtures/testgap-repo/. . && git init -q
   c() { d=$(node -p "new Date(Date.now() - $1 * 864e5).toISOString()"); GIT_AUTHOR_DATE="$d" GIT_COMMITTER_DATE="$d" git commit -q "${@:2}"; }
   git add . && c 170 -m "orders: cart and discounts"
   for x in "140 src/orders/cart.js cart: coupons" "120 src/orders/cart.js fix: coupon below zero" \
            "100 src/orders/discount.js fix: rounding in bulk discount" "80 src/orders/discount.js discount: bulk tiers" \
            "60 src/orders/cart.js Fix removeItem keeping the quantity" "40 src/shared/format.js format: cents" \
            "20 src/generated/schema.js regenerate schema"; do
     set -- $x; d=$1 f=$2; shift 2; echo "// $*" >> "$f"; c "$d" -am "$*"
   done
   sed -i.bak "s|/work/tiny-orders|$PWD|g" coverage/*.json && rm coverage/*.bak && touch coverage/*.json
   git status --porcelain   # only the coverage files, changed by the sed
   ```
3. Keep a second terminal for the session folder of each run:
   ```bash
   cd ~/.cache/agent-artifacts/<folder name>/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```

---

## Check 1: no coverage command, so Claude asks first

`cd /tmp/vc-testgap-app && vc`. **Prompt:**

> /vc:testgap src/server/decisions

**What to look for:**
1. **Before any screen:** `read_skill_record` (skill `testgap`, slug like `server-decisions`) and Reads of `_shared/screens.md`, `resume.md` and `graph.md`.
2. **Coverage:** vc has no coverage script, so Claude **asks in chat** whether to run one, and which, and waits. It runs nothing that installs a package. Answer **no**.
3. **Churn:** `git log --since=6.months` calls on the area, all reads. `git status --porcelain` stays empty.
4. **Heat map** (`content/testgap-<slug>-map.html`): lanes `l-…`, boxes `n-…` with commits and fixes, each with `wf-risk-high`, `-mid` or `-low`, a legend, and a line saying the map has no coverage. At most 25 boxes.
   ```bash
   grep -o 'id="[ln]-[a-z0-9-]*"' content/testgap-*-map.html | sort -u | head -30
   grep -o 'wf-risk-[a-z]*' content/testgap-*-map.html | sort | uniq -c
   ```
   Comment "skip, these are types" on one box. Send.
5. **Gaps** (`content/testgap-<slug>-p1.html`): no card for the box you skipped; cards `g<k>` with verdicts `g<k>-write`, `-later`, `-skip`, a note field, the exported functions (there is no coverage), and a sketch in vitest's style like `tests/server/...` (it should read one of those first). Pick one of each verdict. Send.
6. **Record:** `testgap-<slug>.md`, saved with `save_skill_record`, says the coverage source is none, and lists each gap with its verdict. Claude says in chat that writing the tests is a separate request, and writes none.

**Outcomes:** ✅ all six hold. ❌ a coverage run or an install without asking, or any project edit: copy the chat lines around it. ⚠️ anything else: copy the file name and what is off.

---

## Check 2: coverage JSON from the repo, and resume

Quit vc, then `cd /tmp/vc-testgap-fix && vc`. **Prompt:**

> /vc:testgap src

**What to look for:**
1. **Coverage:** the JSON in `coverage/` is newer than the last commit, so Claude reads it and does not run vitest. It makes the paths relative.
2. **Map:** `cart.js` and `discount.js` high, `schema.js` mid, `format.js` low (risk 4.8, 4.0, 2.0, 0.0); `discount.js` shows no coverage. Comment "Skip, generated" on `schema.js`. Send.
3. **Gaps:** `g1` is `src/orders/cart.js` with `applyCoupon`, `removeItem`, the `if` on line 7 and the conditional on line 9; `g2` is `discount.js`. The sketches import from `vitest` like `tests/cart.test.js`. Check one expected value by hand (`applyCoupon(2450, {kind: "percent", value: 10})` is 2205). Pick **Write** on g1, **Later** on g2 with a note. Send.
4. **Record:** `testgap-src.md` with the coverage source (`coverage/coverage-final.json`), g1 Write and g2 Later with your note.
5. Quit, `vc --continue`, and run the same prompt again. `read_skill_record` returns the record (`found: true`); Claude says what it skips; `schema.js` gets no card.

**Outcomes:** ✅ all five hold. ❌ a vitest run despite the fresh JSON, or `found: false` on the second run: copy the chat lines. ⚠️ wrong functions or a sketch in another style: copy the card.

---

## Cleanup

```bash
git -C ~/path/to/visual-companion worktree remove --force /tmp/vc-testgap-app
rm -rf /tmp/vc-testgap-fix
```

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 0. Smoke test lists vc:testgap, no _shared | | |
| 1. Asks before a coverage run; runs nothing on no | | |
| 1. Map: lanes, boxes, risk classes, "no coverage" line | | |
| 1. Gaps: skipped box left out, sketch in the repo's style | | |
| 1. Record saved, no test written | | |
| 2. Reads the fresh coverage JSON, no run | | |
| 2. Risk order and untested functions as listed | | |
| 2. Resume across vc --continue | | |

Paste the table back with any copied lines. Each ❌ points at a rule in `SKILL.md`: step 1's ask-first rule, the read-only rule, or the resume step.
