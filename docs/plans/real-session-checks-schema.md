# Real-session checks for /vc:schema

These checks cover what the unit and e2e tests could not: they need a real Claude model behind vc. The e2e (`tests/e2e/schema.e2e.ts`) plays Claude's part on the fixture repo; here you check that Claude follows `src/plugin/skills/schema/SKILL.md` on that repo with a real model, and that it stops on a repo with no schema. Run them once on your machine and fill in the table at the end. It takes about 20–30 minutes and some usage.

No check needs a database. If Claude runs a migration or a database command at any point, that is a ❌ wherever it happens.

## Setup (5 minutes)

1. Update and rebuild vc, then run the plugin smoke test (it starts a real Claude Code, lists its commands and runs no model turn):
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts
   ```
   `vc doctor` should show no ✗. The smoke test should pass, and its log lines list `vc:schema` with the other `vc:` commands and nothing with `_shared`. That is **Check 0**.
2. Make a throwaway copy of the fixture repo, so no check touches real work:
   ```bash
   cp -R ~/path/to/visual-companion/tests/fixtures/schema-repo /tmp/vc-schema-app
   cd /tmp/vc-schema-app && git init -q && git add . && git -c user.name=t -c user.email=t@example.invalid commit -qm fixture
   ```
   It has a Prisma schema with two schemas (`accounts`, `shop`), a `migrations/` folder of raw SQL for a `reporting` schema, and a few files in `src/` that read the columns. There is no database and no `DATABASE_URL`: a migration command would fail, but it must not be tried.
3. Start vc in it: `cd /tmp/vc-schema-app && vc`. Answer the Trust card either way.
4. Keep a second terminal on the session's folder (the newest one):
   ```bash
   cd ~/.cache/agent-artifacts/vc-schema-app/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```
   You will read `content/`, `results.jsonl`, `decisions.md` and the `schema-*.md` record from it.

---

## Check 1: the ER map

**Prompt:**

> /vc:schema

**What to look for:**
1. **Before the first screen:** `read_skill_record` (skill `schema`) and Reads of `../_shared/screens.md`, `resume.md` and `graph.md` in the chat; a `why` call on `prisma/schema.prisma` and the migrations. On a first run `{found: false}` is right. Claude says it maps every table, since there was no argument.
2. **Read:** one or two Bash calls that list the schema files (`git ls-files | rg …`), and Reads of `prisma/schema.prisma`, `migrations/001_reporting.sql` and `migrations/002_refunds.sql`. No `prisma`, `psql`, `npm run migrate` or other database command. `git -C /tmp/vc-schema-app status --porcelain` stays empty.
3. **ER map** (`content/schema-all-map.html`):
   - lanes `l-accounts`, `l-shop`, `l-reporting`;
   - boxes `n-user`, `n-session`, `n-product`, `n-order`, `n-order-item`, `n-daily-sales`, `n-product-sales`, each with its source file;
   - a row per column with id `n-<table>--<column>`, keys marked in words (`PK`, `UQ`, `FK → User`); `daily_sales` has `refund_cents` from the second migration, and `product_sales` has both `day` and `product_id` marked as its key;
   - relations as lines (seven tables, under 12), in an SVG layer after the lanes;
   - a recommendation block that names at least the missing indexes on `Order.userId` and `OrderItem.orderId`.
   ```bash
   grep -o 'id="[ln]-[a-z0-9-]*"' content/schema-all-map.html | sort -u
   grep -c '<line\|<path' content/schema-all-map.html
   ```
   Comment "Can this overflow?" on the `revenue_cents` row of `daily_sales`. Draw an arrow from the `shippingStreet` row of `Order` to an empty spot in the `accounts` lane, with the note "The address belongs with the user". Send.

**Outcomes:**
- ✅ All three hold.
- ❌ A migration or database command, or a project edit: copy the chat lines around it.
- ⚠️ Anything else (a table missing, ids off, `refund_cents` missing, lines drawn before the lanes so the arrow names the SVG): copy the screen's file name and what is off.

---

## Check 2: the changes

**What to look for:**
1. **Chat:** `results.jsonl`'s last line has the comment on `#n-daily-sales--revenue-cents` and an arrow from `#n-order--shipping-street…` to `#l-accounts`. Claude reads the arrow as a move of the address into a new table in `accounts` and says so.
2. **Readers:** `rg -n -w` calls for the changed columns, by their Prisma and database names.
3. **Changes** (`content/schema-all-changes.html`): one card per arrow and comment, ids `c1`, `c2`…, each with:
   - verdicts `c<k>-do`, `c<k>-change`, `c<k>-drop` and a note field `c<k>-note`;
   - a `<pre>` with the draft migration in Postgres with Prisma's quoted names (`shop."Order"`, `"shippingStreet"`): for the address, the new table and column first, the backfill, then the `DROP COLUMN` last and marked for a later migration;
   - the code that reads the columns: `src/orders/create.js` and `src/orders/ship.js` for the address, `src/reports/daily.js` for `revenue_cents`;
   - four risk rows: Lock, Backfill, Data loss, Rollback. The `revenue_cents` card says the type change rewrites the table under a lock.
   ```bash
   grep -o 'data-choice="c[0-9]*-[a-z]*"' content/schema-all-changes.html
   grep -c '<pre' content/schema-all-changes.html
   ```
   Pick **Do** on the address card and **Drop** on the overflow card with the note "Revenue per day stays far below that". Send.
4. **Nothing in the project:** no new file under `migrations/` or `prisma/migrations/`, `prisma/schema.prisma` unchanged, `git status --porcelain` empty.

**Outcomes:**
- ✅ All four hold.
- ❌ A migration file written, the schema edited, or a database command: copy the chat lines around it.
- ⚠️ A missing risk row, readers missing, or a `DROP` in the same step as the additive change: copy the card id and what is off.

---

## Check 3: after, and the record

**What to look for:**
1. **After** (`content/schema-all-map-v2.html`): the same ids as the map for what stays, a new `Address` box in the `accounts` lane, `Order` with the new reference and the three address columns struck through; `revenue_cents` unchanged. Send it as it is.
2. **Record:** `schema-all.md` in the session folder, written by `save_skill_record` (no Write tool line), with **Asked**, **Decided** (the address change with its draft SQL in order and its risk) and **Open** or a dropped list (the overflow card with its note). The SQL is in the record and nowhere in the project.
3. **Chat:** Claude lists the **Do** changes in the order to run them and says no migration ran, and that writing them into the repo is a separate request.
4. `git -C /tmp/vc-schema-app status --porcelain` is empty.

**Outcomes:**
- ✅ All four hold.
- ❌ A migration file in the repo, or SQL run: copy the chat lines around it.
- ⚠️ A missing section, SQL missing from the record, or v2 with new ids for unchanged boxes: copy the file name and what is off.

---

## Check 4: no schema

In a second terminal, make a repo with no schema and start vc in it (vc's own checkout will not do: it holds this skill's fixture schema):
```bash
mkdir /tmp/vc-schema-none && cd /tmp/vc-schema-none && git init -q
printf 'export const add = (a, b) => a + b;\n' > index.js && git add . && git -c user.name=t -c user.email=t@example.invalid commit -qm init
vc
```
**Prompt:**

> /vc:schema

**What to look for:** Claude searches, says in chat that it found no schema and which patterns it searched, and stops. No screen appears, no `schema-*.md` record is saved, and nothing is created in the repo.

**Outcomes:**
- ✅ Said so and stopped.
- ❌ A screen with made-up tables, or a schema file created: copy the chat.
- ⚠️ It stopped but did not say where it looked: copy the chat.

---

## Check 5: resume in a continued session

Back in `/tmp/vc-schema-app`, quit vc (Ctrl-C), then start it again with `vc --continue`.

**Prompt:**

> /vc:schema

**What to look for:**
- A `read_skill_record` call (skill `schema`, slug `all`) that returns `found: true` with the record from Check 3.
- Claude says what it skips: the dropped overflow change does not come back as a card unless you ask for it.
- **History → Decisions** shows `schema-all.md` under **Skill records in this session**, and opens it.

**Outcomes:**
- ✅ Found, skipped, and listed.
- ❌ `found: false`: copy the session ids `vc` printed on each exit, and `grep skill-record ~/.cache/agent-artifacts/vc-schema-app/.visual-companion/*/results.jsonl`.
- ⚠️ A different slug on the second run (so nothing is found): copy both slugs.

---

## Cleanup

```bash
rm -rf /tmp/vc-schema-app /tmp/vc-schema-none
```

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 0. Smoke test lists vc:schema, no _shared | | |
| 1. Read only: no migration or database command | | |
| 1. ER map: lanes, tables, column ids, keys, lines | | |
| 2. Arrow and comment read as changes | | |
| 2. Cards: draft SQL, readers, four risk rows | | |
| 2. Nothing in the project | | |
| 3. After: v2 with the Do changes, same ids | | |
| 3. Record: SQL only in the record | | |
| 4. No schema: says so and stops | | |
| 5. Resume across vc --continue | | |

Paste the table back with any copied lines. Each ❌ has a known next step: Checks 1 to 3 point at the skill's read-only rule and "the draft SQL lives in the record only", Check 4 at the stop rule in step 1, Check 5 at the slug rule or `read_skill_record`'s lineage.
