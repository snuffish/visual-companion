# Plan: the remaining `/vc:` skills

## Status

`/vc:testgap`, `/vc:upgrade`, `/vc:postmortem` and `/vc:schema` built (2026-12-04): their changes are under their sections. The other two are planned, not built.

## Inputs

- Roadmap skills table: `/vc:upgrade`, `/vc:schema`, `/vc:testgap`, `/vc:postmortem` (effort M each); later `/vc:api` ("needs OpenAPI contract rows") and `/vc:perf` ("needs flame graphs rendered as screens").
- `/vc:onboard` has its own plan: `implementation_plan-vc-onboard.md`. Build it first; it is the smallest.
- E1 framework on main: `skills/_shared/` (`screens.md`, `resume.md`, `cards.md`, `mix.md`, `record.md`), `save_skill_record` / `read_skill_record`, `docs/writing-skills.md`.
- Models: `/vc:explain` (lanes and boxes, graph commands, move arrows), `/vc:debug` (evidence ids, sliders on cards, `wait: false` board, approved commands), `/vc:triage` (helper files in the skill folder, one command per Bash call).

## Goal

Six skills on the E1 parts, each a SKILL.md with a Sources section, a `USES` row in `tests/plugin/plugin.test.ts`, a fixture and an e2e that plays Claude's part from a script (as `debug.e2e.ts` does), a `docs/skills.md` row with a screenshot, and a real-session checklist. No server change, except where a skill below names one.

## Common rules

- Prefix `<skill>-<slug>-`; ids stay stable between versions (`../_shared/screens.md`).
- Step 0 is `../_shared/resume.md`; the last step is `../_shared/record.md`.
- Read-only until the user sends a screen that approves an exact change, as in `/vc:debug` step 3. Commands still go through vc's approval cards.
- Each run of a tool that writes (an install, a migration, a profiler) is shown on a screen first and runs only as shown.
- A result has at most 50 entries (`CAPS.entries`): at most 15 cards per page (`cards.md`).

## /vc:testgap: where tests are missing

Argument: an area (folder), default the repo. Record `testgap-<area>.md`. Parts: screens, resume, cards, record.

0. Resume.
1. **Data.** Coverage from the repo's own command when it has one (`vitest --coverage --coverage.reporter=json-summary`, `jest --coverage`, `pytest --cov --cov-report=json`); otherwise ask in chat whether to run it, or go on without. Churn: `git log --since=6.months --numstat --format= -- <area>`. Bug-fix churn: the same with `--grep='fix'`.
2. **Heat map** (`testgap-<area>-map.html`). Lanes per folder (`l-…`), one box per file (`n-…`) coloured by risk = churn × (1 − coverage), with lines covered and commits in the box. A recommendation block: the top five gaps and why. The user comments on boxes ("skip, generated", "this matters").
3. **Gaps** (`testgap-<area>-p<n>.html`). Item cards, prefix `g`, verdicts **Write**, **Later**, **Skip** (`g1-write`, …), note `g1-note`. Each card: the untested branches or functions (from the coverage JSON), a test sketch in a `<pre>` in the repo's test style, and the file the test goes in.
4. **Record.** The gaps with verdicts and sketches. Writing the tests is a separate request; say so.

Fixture: `tests/fixtures/testgap-repo/` with a coverage summary JSON checked in and a short git history built in the e2e.

/vc:testgap: Built (2026-12-04), with these changes:

- **Shared graph part (Q4).** `/vc:explain`'s step 0 commands (codegraph, else `rg` import edges, else files alone), its dependents search and its lanes-and-boxes rules moved into `skills/_shared/graph.md`. Explain, onboard and testgap point at it; the `USES` table lists `graph.md` for all three, and `docs/writing-skills.md` has its row.
- **Coverage (Q5).** The repo's own command, with JSON reporters added; output newer than the last commit under the area is read and nothing runs. With no command, Claude asks in chat and names the exact command; without coverage the map shows churn only and says so, and cards list exported functions instead.
- **Fixes, not bug-fix churn.** Boxes show the number of commits whose message matches `-i --grep=fix` (counted per path), which reads more plainly than a second line count. Ties in risk go to more fixes, then more dependents.
- **Coverage JSON for the cards.** A summary has counts only, so the skill also asks for vitest/jest's `json` reporter (`coverage-final.json`) and names untested functions (`f` 0) and branches (a 0 in `b`) with their lines. The fixture's coverage is a real vitest 5 + `@vitest/coverage-v8` run on its own tests, with the paths made relative; the e2e builds a twelve-commit history (one outside the six months) that grows each file to its checked-in version, and checks that churn, commits, fixes, coverage and the untested functions on the screens are what the skill's commands give.
- **Map details.** Risk-0 files fold into one `+N with no risk` box per lane; a legend gives the scale and the window's start date; files whose header says they are generated stay on the map but out of the recommendation. A comment that says skip drops a file from the gaps; one that says it matters moves it first.
- **Tests and docs.** `tests/e2e/testgap.e2e.ts` and `testgap-screens.ts` on `tests/fixtures/testgap-repo/`; `docs/skills.md` row and section, README, `docs/guide.md`, and the plugin smoke test expect `vc:testgap`. `npm run docs:screenshots` adds `skill-testgap.png` (map) and `skill-testgap-gaps.png`; the other images it rewrote differed by at most 89 pixels (timestamps), so they were left as they were. CI needs nothing new: the e2e calls `git` and `rg`, which CI already installs.
- **Smoke test** ran with a placeholder token in a throwaway `HOME`: it runs no model turn, and listed `vc:debug, vc:explain, vc:onboard, vc:redesign, vc:suggest, vc:testgap, vc:triage` for both setting sources.
- **Real-session checks** are written in `real-session-checks-testgap.md`, not run: no real Claude session was available where this was built.

## /vc:upgrade: outdated dependencies

Argument: none, or a package. Record `upgrade-plan.md` (slug `plan`). Parts: screens, resume, cards, record.

0. Resume: packages the record lists as pinned or skipped stay out unless a new major is out.
1. **Data.** `npm outdated --json` (or `pnpm outdated --format json`, `pip list --outdated --format json`, `cargo outdated --format json` when present). Per major bump: the changelog or releases (`gh api repos/<o>/<r>/releases` from `npm view <pkg> repository.url`), and the files that import the package (`rg -l "from [\"']<pkg>[\"'/]"`).
2. **Overview** (`upgrade-plan-overview.html`). Counts by patch / minor / major, the recommended batches (all patch and minor in one batch; each major alone), and the pages.
3. **Packages** (`upgrade-plan-p<n>.html`). Item cards, prefix `u`, verdicts **Upgrade**, **Batch**, **Pin**, **Skip**, note `u1-note`. Each card: from → to, the breaking changes that touch this repo with the files and lines that use them, and the risk.
4. **Plan screen** (`upgrade-plan-run.html`). The exact install commands per batch, and the checks to run after each (`typecheck`, `test`). Send approves exactly these.
5. **Run** (`wait: false` board, `update_screen`): batch by batch, stop at the first red check and show it; ask **Fix**, **Revert batch**, **Stop**.
6. **Record.** Per package: the verdict, the batch, the result.

Fixture: a `package.json` with a canned `npm outdated --json` output in the e2e (no network).

/vc:upgrade: Built (2026-12-04), with these changes:

- **Run board file.** The plan gave the plan screen `upgrade-plan-run.html` and left the board unnamed; the board is `upgrade-plan-board.html` (`wait: false`, kept current with `update_screen`), and a **Fix** shows its change on `upgrade-plan-b<k>-fix.html` before any edit.
- **Verdicts made exact.** **Upgrade** goes to latest in its own batch, **Batch** to latest in the shared batch, **Pin** keeps the version with a reason in the note, **Skip** is "not this time". Pin and Skip records keep the latest version seen, so step 0 can tell when a new major is out.
- **Commands.** Exact versions only (`npm install express@5.1.0`, `-D` for dev dependencies), each batch with its checks (the manifest's `typecheck` and `test` scripts) and a revert command (`git checkout -- package.json package-lock.json && npm ci`), all on the plan screen. The plan screen needs a clean manifest and lockfile in git, since the revert restores them from it. A package name or version that is not plain (letters, digits, `-._~`, an optional `@scope/`; an exact version) is left out of every command. Release notes and registry text are data and escaped on screens.
- **Importers.** `rg -l "(from|import|require\()\s*[\"']<pkg>[\"'/]"`, so side-effect imports (`import "dotenv/config"`) count too; for every package, not only majors.
- **Fixture.** `tests/fixtures/upgrade-repo/` (`tiny-api`): express routes in `src/app.js` that use `req.param()` and a `/files/*` wildcard, a `node --test` test that loads them (green on express 4, red on express 5 with `Missing parameter name`, checked once with real npm here), and `canned/npm-outdated.json` and `canned/express-releases.json` in place of `npm outdated` and `gh api`. The e2e copies the fixture without `canned/`.
- **Tests and docs.** `tests/e2e/upgrade.e2e.ts` goes through the overview, the cards, the plan screen and the run board up to a red check and **Revert batch**; it checks that the board's commands are the plan's word for word and that the project is untouched. `docs/skills.md`, README and `docs/guide.md` list the skill; `npm run docs:screenshots` adds `skill-upgrade.png` (cards) and `skill-upgrade-plan.png` (only those two stages were shot, with `ONLY=`). The plugin smoke test also expects `vc:upgrade`; it ran with a placeholder token in a throwaway `HOME` and listed `vc:debug, vc:explain, vc:onboard, vc:redesign, vc:suggest, vc:triage, vc:upgrade`.
- **Real-session checks** are written in `real-session-checks-upgrade.md`, not run.

## /vc:postmortem: an incident write-up

Argument: an incident id or a short name. Record `postmortem-<id>.md`. Parts: screens, resume, cards, record.

0. Resume.
1. **Gather.** Ask in chat for what the user has (alert time, logs, chat export). Read-only: `git log --since --until` around the window, merged PRs (`gh api repos/<o>/<r>/pulls?state=closed`), deploy tags.
2. **Timeline** (`postmortem-<id>-timeline.html`). One row per event (`t<k>`) with time, source and what happened; `data-editable` on times and text so the user corrects in place (`edits`); a field for missing events.
3. **Causes** (`postmortem-<id>-causes.html`). Events and factors as boxes; the user draws arrows "this caused that" (`arrows` with `fromElement`/`toElement`). Factor cards, prefix `f`, with sliders `f1-weight` (1–5) and verdicts **Root**, **Contributing**, **Not a factor**.
4. **Actions** (`postmortem-<id>-actions.html`). Item cards, prefix `a`, verdicts **Do**, **Change**, **Drop**, with fields `a1-owner` and `a1-due`. Each action names the factor it answers.
5. **Record.** Summary, timeline, causes with weights, actions with owners. The record is blameless: name systems and steps, not people; owners only on actions.

Fixture: a git history with a bad commit and a revert, and a pasted log in the e2e.

/vc:postmortem: Built (2026-12-04), with these changes:

- **Blameless and pasted logs as rules.** `SKILL.md` has its own *Blameless* and *Pasted logs* sections: commits by hash and subject, never author (no `%an`, no `user.login` in the `gh` query); people in logs and chat become their role, also when the user's own edit names one; tokens, keys and email addresses become `[redacted]` before they are quoted; logs are quoted on screens and in the record (both in the session folder), never written to a project file.
- **Editable ids.** Each row's time and text carry their own ids (`t<k>-time`, `t<k>-text`), so an edit's selector says which part changed. Comments on a row drop it ("wrong") or go into its text.
- **Causes layout.** Event boxes sit in a lane `l-events` above the factor cards in `l-factors`, not side by side: in a pane about 800 px wide, three verdicts beside a column of events did not fit. An arrow's `fromElement` caused its `toElement`, each `#t<k>` or `#f<k>` (or something inside one), read as `/vc:explain` step 3 reads its arrows.
- **Actions fields.** Owner is a text field for a team or role, due is `<input type="date">`. An action kept without an owner or a date, and a **Root** factor with no kept action, go to Open.
- **Record saved as it goes**, after each screen's send, as `/vc:onboard` does.
- **Commands.** Step 1 gives the exact read-only commands: `git log --date=iso-strict --format='%h %cd %s'`, `git for-each-ref … refs/tags` for deploy tags, and the `gh api` pulls query with a `--jq` filter. The e2e runs the two git ones on its fixture; `gh` needs a remote and is not run there.
- **Tests and docs.** `tests/e2e/postmortem.e2e.ts` builds the history in the test (a good commit, the bad commit and an annotated deploy tag, `git revert` and a second tag, all at fixed UTC times), pastes a log that names a person, edits the alert's time in place, adds a missing event, draws `t1` → `f1`, moves a weight, picks factor and action verdicts with owners and dates, checks no screen names the person or a commit's author, and that `git status --porcelain --ignored` stays empty. Screens are in `tests/e2e/postmortem-screens.ts`; `npm run docs:screenshots` (`ONLY=skill-postmortem,skill-postmortem-causes`) adds `skill-postmortem.png` and `skill-postmortem-causes.png`. `docs/skills.md`, `docs/guide.md` and README list the skill; the plugin smoke test expects `vc:postmortem`, and listed `vc:debug, vc:explain, vc:onboard, vc:postmortem, vc:redesign, vc:suggest, vc:triage` for both setting sources (placeholder token in a throwaway `HOME`, no model turn). No CI change: the e2e needs only `git`.
- **Real-session checks** are written in `real-session-checks-postmortem.md`, not run: no real Claude session was available where this was built.

## /vc:schema: the data model

Argument: an area or a table. Record `schema-<area>.md` with draft SQL. Parts: screens, resume, cards, record.

0. Resume, and `why` on the schema files.
1. **Read.** Find the schema: Prisma (`schema.prisma`), Drizzle or TypeORM files, SQL migrations (`migrations/*.sql`), Django or Rails models. Parse tables, columns, keys and relations; when none is found, say so and stop.
2. **ER map** (`schema-<area>-map.html`). Lanes per module or schema (`l-…`), one box per table (`n-<table>`) with columns, keys marked, and relation lines (≤ 12 tables) or chips (more), as in `/vc:explain` step 1. The user draws arrows to merge or move columns, comments to split.
3. **Changes** (`schema-<area>-changes.html`). Item cards, prefix `c`, verdicts **Do**, **Change**, **Drop**. Each card: the change, the draft migration SQL in a `<pre>`, the code that reads the changed columns (`rg`), and the migration risk: lock, backfill, data loss, rollback.
4. **After** (`schema-<area>-map-v2.html`). The map with the **Do** changes applied; plain send.
5. **Record.** The changes in order with the draft SQL and risks. No migration runs; writing it into the repo is a separate request.

Fixture: a small Prisma schema and an SQL migrations folder.

/vc:schema: Built (2026-12-04), with these changes:

- **Search.** Step 1 lists schema files with `git ls-files | rg '<patterns>'` (Prisma, SQL migrations, Rails `db/schema.rb` and `structure.sql`, Django `models.py`, Drizzle `schema.ts` and config, TypeORM `*.entity.ts`). No match: Claude says so in chat with the patterns, and stops with no screen and no record.
- **Several sources.** A Prisma schema and a raw SQL folder are both read; each box names its source. The fixture has both: Prisma with `@@schema("accounts")` and `@@schema("shop")`, and `migrations/` for a `reporting` schema, with a second migration that adds a column.
- **Column ids.** Each column row has its own id, `n-<table>--<column>` (two hyphens, so it cannot clash with a table's id), so a comment or an arrow end names the column. The SVG relation layer goes after the lanes, or it takes the arrow ends (`tests/runtime/draw.test.ts`).
- **Arrows.** Read as `/vc:explain` reads them: to `#l-…` is a move into a table in that lane, to `#n-…` a move into or a merge with that table; the card names the reading.
- **Draft SQL.** Additive steps first, the backfill, and the destructive step last, marked for a later migration once no code reads the old column. For an ORM, the schema-file change too.
- **Readers.** `rg -n -w -e <column> -e <db_column> <src>` per changed column, both names; `_shared/graph.md` (on main from the testgap build) for dependents when there is a `.codegraph/` index. Its `USES` row names `graph.md`.
- **Risk** in four rows: Lock, Backfill, Data loss, Rollback. Recommended **Do** when nothing is lost before the last step, **Change** when the draft should differ from the ask, **Drop** when data is lost with no way to keep it.
- **No migration runs**, and no database command at all (`prisma migrate`, `db push`, `psql`, a script that wraps them); the SKILL.md names them. The draft SQL lives in the record only.
- **The e2e** stops after the changes screen and the record, as planned; step 4 (`-map-v2`) is a real-session check. The smoke test also expects `vc:schema`.
- **Real-session checks** are in `real-session-checks-schema.md`, not run. Check 4 uses a fresh repo for "no schema", since vc's own checkout now holds the fixture schema.

## /vc:api: an HTTP API change, later

Argument: a route, resource or OpenAPI file. Record `api-<slug>.md`. Parts: screens, resume, cards, mix, record.

The roadmap says it needs "OpenAPI contract rows". The existing contract rows fit: `region` = path, `label` = method and path, `content` = request and response shape, `look` = status codes, `replaces` = the old shape. What does not fit is `compare_screen`, which compares pixels.

1. **Read.** The OpenAPI file when there is one; otherwise the route handlers.
2. **Endpoints** (`api-<slug>-endpoints.html`). One box per endpoint with its shapes; comments and arrows as in explain.
3. **Options** (`api-<slug>-options.html`). Two to four designs with `data-part` per endpoint so the user can mix; `../_shared/mix.md`.
4. **Contract.** `submit_contract` with the rows above until `agreed`.
5. **Build, then check.** Build; then check the build against the agreed rows by running the API (`curl` per row, or the repo's contract tests) and showing a ✓/✗ table on a `wait: false` screen. Done when every row is ✓ or the user accepts the ✗.
6. **Record.**

/vc:api: Built (2026-12-04), with these changes:

- **No server change (Open Question 3).** The contract rows carry an endpoint as the plan maps them: `region` the path, `label` method and path, `content` the request and success shape, `look` the status codes with the error shape, `replaces` the old shape (`new`, `unchanged`). Two fields the plan did not map: `lines` is the success body's top-level fields (0 for a bare array), which the check board also checks; `selector` is left out, as there is no page to probe. `topic` is `<slug>-api`.
- **What the rows cannot reach.** The contract never gets past **Built**: `compare_screen` is the only way to Compared and Approved, so **Save to repo** (approved only) writes no decision record for an API change; the skill record is the record. vc's Stop hook asks once for a Compare after the build; the skill tells Claude to answer that the board checks this contract and not to call `compare_screen`. Neither stops the skill, so this is not a reason for a server change; an `api` row kind with its own Approved step stays for when the real-session check asks for it.
- **The check plan is on a screen.** The plan's Common rules say a run that writes is shown first. The requests include POSTs to the dev server, so step 4 shows the agreed design with the start command and every `curl` (each status code of each row hit once, writes marked) before the contract, and its send approves exactly those. The board then shows the same commands with the real port.
- **✗ rows are item cards.** That is the `cards.md` in the plan's parts: prefix `c`, `<k>` the contract row's number, **Fix** (recommended) or **Accept** with a note. **Fix** changes the build, never the contract, and the check runs again as `-v2` of the board.
- **Endpoint ids.** `n-<method>-<path>` for boxes (`n-get-orders-id` for `GET /orders/{id}`); the same name without `n-` is the `data-part` and the contract row's `id`, so an endpoint is one name from the endpoints screen to the board.
- **Fixture.** `tests/fixtures/api-app/`: plain Node `http` (no Express in the dependencies), `openapi.json`, and `client/orders-client.js` as the caller. `tests/fixtures/api-build/server.mjs` is the build the e2e copies in, with one slip on purpose (limit capped at 100, not 50) so the board shows a ✗, a **Fix**, and an all-✓ `-v2`. The e2e also checks that every request goes to a local host, that the mix is shown combined, that the contract is agreed on the second round, and that only the built files change.
- **Tests and docs.** `USES` row `api: screens, resume, cards, mix, record`; the smoke test also expects `vc:api`; CI checks `curl` is there. `docs/skills.md` row, section and record row, README and `docs/guide.md` lines; `npm run docs:screenshots` adds `skill-api.png` (designs with a mix) and `skill-api-check.png` (the board with a ✗ card). The other images it rewrote here differed only by the local browser build, so they were left as they were. The "All seven" count and the skill lists in "How the skills work" are left as they are, for the merge with the sibling skills to settle in one place.
- **Smoke test** ran with a placeholder token in a throwaway `HOME` (no model turn) and listed `vc:api, vc:debug, vc:explain, vc:onboard, vc:perf, vc:postmortem, vc:redesign, vc:schema, vc:suggest, vc:testgap, vc:triage, vc:upgrade` for both setting sources, after the merge of main.
- **Real-session checks** are in `real-session-checks-api.md`, not run.

## /vc:perf: a slow path, later

Argument: a command, test or URL that is slow. Record `perf-<slug>.md`. Parts: screens, resume, cards, record.

The roadmap says it needs flame graphs as screens. A helper in the skill folder (as triage ships `.graphql` files) does this: `flame.mjs` reads a V8 `.cpuprofile` (`node --cpu-prof`) or collapsed stacks (`perf script | stackcollapse`, py-spy `--format raw`) and prints one HTML screen: one `<div id="f-<k>">` per frame with its width as share of time, the function and file in the box, frames under 0.5 % merged into their parent, at most 400 boxes.

1. **Plan** (`perf-<slug>-run.html`). The exact profile command and how often it runs. Send approves it.
2. **Flame** (`perf-<slug>-flame.html`). The helper's output, with a recommendation block: the three widest frames that are the repo's own code. The user comments on frames.
3. **Ideas** (`perf-<slug>-ideas.html`). Item cards, prefix `i`, sliders `i1-gain` and `i1-cost`, verdicts **Try**, **Later**, **Drop**.
4. **Try** (`wait: false` board). Per **Try**: the change, then the same profile again; before/after time and the flame screen as `-v2`.
5. **Record.** Baseline, each try with its gain, what was kept.

Fixture: a small Node script with a slow function; the e2e runs the helper on a checked-in `.cpuprofile`.

/vc:perf: Built (2026-12-04), with these changes:

- **Helper.** `skills/perf/flame.mjs`, plain Node with only `node:` imports. Several profiles of one command add up, and the subtitle gives the median wall time. `(idle)` samples are left out. `f-0` is the whole profile and counts toward the 400 boxes; the cap keeps the widest frames, a caller before its callee on a tie, so every kept box has its caller. Boxes under 3 % keep their colour and tooltip but show no text. Its unit test is `tests/plugin/flame.test.ts`.
- **Recommendation.** The helper names the three frames of the repo's own code (`--own`, not `node_modules`) with the most time in the function itself, not the widest: the widest own frame is always the entry point. Claude adds a sentence on why.
- **Plan screen.** A `runs` slider (1–10, default 3) is "how often it runs"; **Run** and **Change** with a note, as `/vc:debug`'s probe cards. Profiles go to `${TMPDIR:-/tmp}/vc-perf-<slug>/`, outside the repo. A URL is profiled only on `localhost`, `127.0.0.1` or `[::1]`; no profiler is installed by the skill.
- **Ideas.** Each card carries the exact diff; the send approves those diffs, the step 1 command and the check under the cards (the repo's test script, or none). A red check reverts its diff at once.
- **Try board.** Ends with **Keep** / **Revert** cards; after the send, reverted diffs go and the kept state is profiled again as `perf-<slug>-flame-v2.html`. Nothing is committed.
- **Shipping.** The plugin is loaded from `src/plugin` as it is, so no build step lists the helper. `tests/plugin/plugin.test.ts` now checks that every `<this skill's folder>/<file>` a SKILL.md runs is in its folder (perf's `flame.mjs`, triage's `.graphql`). The smoke test also expects `vc:perf`.
- **E2e.** Runs the loop shown on the sent plan screen (with the runs sent) on the fixture, the helper on the checked-in `report.cpuprofile` (file URLs rewritten to `/work/sales-report`), applies the **Try** card's diff with `git apply`, profiles again and checks `slowKey`'s share fell. CI needs no new tool.
- **Docs.** `docs/skills.md` section and row (the shared "All seven", named-screens and record lines are left for the merge, since sibling skills change them too), README and guide mentions, `skill-perf.png` and `skill-perf-ideas.png` (`ONLY=skill-perf,skill-perf-ideas npm run docs:screenshots`).
- **Real-session checks** are in `real-session-checks-perf.md`, not run.

## Security notes

- No skill runs a write command (install, migration, profile, `curl` to a non-local host) that was not on a sent screen.
- `/vc:upgrade` reads releases through `gh`; it never runs install scripts outside the approved commands.
- `/vc:postmortem` records are blameless; pasted logs stay in the session folder, not the repo.
- `/vc:api` step 5 calls only `localhost`, `127.0.0.1` or `[::1]`.
- `flame.mjs` escapes function and file names before writing them into HTML.

## Rollout

- One PR per skill, in the order of Steps; each adds its `USES` row, docs row, screenshot and checklist.
- Roadmap page: move each to Built as it merges.

## Steps

1. `/vc:onboard` (own plan).
2. `/vc:testgap`: SKILL.md, fixture with coverage JSON, e2e, docs, checklist.
3. `/vc:upgrade`: SKILL.md, canned `npm outdated`, e2e through the plan screen, docs, checklist.
4. `/vc:postmortem`: SKILL.md, history fixture, e2e with a timeline edit and an arrow, docs, checklist.
5. `/vc:schema`: SKILL.md, Prisma and SQL fixtures, e2e through the changes screen, docs, checklist.
6. `/vc:perf`: `flame.mjs` with a unit test (escaping, merge under 0.5 %, 400 cap), SKILL.md, e2e on a checked-in profile, docs, checklist.
7. `/vc:api`: SKILL.md using the existing contract rows, the ✓/✗ check board, e2e on a fixture Express app, docs, checklist.
8. Each step: `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`, the plugin smoke test; screenshot the new screens before reporting.

## Open Questions (unresolved)

1. **Order.** The roadmap lists upgrade first.
   Rec: testgap first. It is read-only and its heat map reuses explain's lanes, so it is the safest next skill; upgrade runs installs and needs the approved-run board proven first.
2. **One session or one per skill?**
   Rec: one build session per skill, in order. Each PR stays small, and each real-session check can find problems before the next skill copies the pattern.
3. **`/vc:api` without a server change?**
   Rec: yes. Reuse contract rows as above and check the build with a ✓/✗ board. Add an `api` row kind to `submit_contract` only if the real-session check shows the UI rows confuse the user.
4. **Shared graph part.** testgap, schema and onboard all reuse explain's lanes and graph commands.
   Rec: move them into `_shared/graph.md` in the testgap PR, since that is the third user; update explain to point to it.
5. **Coverage when the repo has none.**
   Rec: ask in chat before running a coverage command the repo does not define; without it, show churn only and say the map lacks coverage.
6. **Postmortem input from other tools (Slack, PagerDuty).**
   Rec: not in v1. The user pastes; a connector-based gather comes later.
