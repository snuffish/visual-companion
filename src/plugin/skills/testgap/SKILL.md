---
name: testgap
description: Find where tests are missing in vc's pane - a heat map of an area's files coloured by risk (churn and bug fixes against coverage), then one card per gap with the untested functions, a test sketch in the repo's style and Write, Later or Skip. Edits nothing; writing the tests is a separate request. Use for /vc:testgap, "where are we missing tests?", "what should I test first?", "show me risky untested code".
argument-hint: "[<folder>]"
---

# /vc:testgap: where tests are missing, by risk

The arguments name an area (a folder). With none, the area is the repo's source root (`src/`, `lib/`, or the repo when neither exists): say which in chat. Steps 2 and 3 are screens (`../_shared/screens.md`, Opening); step 3 can take more than one page.

This skill reads. It edits no project file and writes no test: writing them is a separate request. The one command that is not a read is a coverage run (step 1), and only the repo's own or one the user agreed to in chat.

## Every screen

- Follow `../_shared/screens.md`: the prefix is `testgap-<slug>-`, where `<slug>` names the area (`testgap-orders-map.html`; `src` for the default).
- Ids: `l-<slug>` for a lane and `n-<slug>` for a file's box (`../_shared/graph.md`), `g<k>` for a gap. A gap keeps its number between pages, versions and runs: number them in risk order on the first gaps page, and give a gap found later the next free `g<k>`.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `testgap`, slug `<slug>`. Gaps the record lists as **Skip** stay out unless the file changed since (`git log -n 1 --format=%cs -- <file>` after the record's date). Gaps marked **Write** that now have a test are done: say so.
1. **Data.** In as few Bash calls as you can.
   - **Coverage.** When the repo defines a coverage command (a `coverage` script in `package.json`, `--coverage` in the test script, a `[tool.coverage]` or `pytest-cov` setup), run it with JSON reporters: per file, both the summary and the functions and branches.
     - vitest: `npx vitest run --coverage --coverage.reporter=json-summary --coverage.reporter=json` writes `coverage/coverage-summary.json` and `coverage/coverage-final.json`.
     - jest: `npx jest --coverage --coverageReporters=json-summary --coverageReporters=json`, the same two files.
     - pytest: `pytest --cov=<area> --cov-report=json` writes `coverage.json`, with `missing_lines` and `functions` per file.
     - When a coverage JSON is already there and newer than the last commit (`git log -n 1 --format=%ct` against its modification time), read it instead of running.
     - With no coverage command: ask in chat whether to run one, and which, before you run it, and wait for the answer. With a no, go on with churn only, and say on the map that it has no coverage.
   - Paths in coverage JSON are absolute: make them relative to the repo root. A source file under the area that is not in the JSON was never loaded by a test: count it as 0 % covered.
   - **Churn.** `git log --since=6.months --format=%h --name-only -- <area>` counts the commits per file; the same with `--grep='fix' -i` counts the bug-fix commits.
   - **Risk** per file: `(commits + fix commits) × (1 − lines covered %)`. Rank the files by it. Leave out test files, and files a comment or the record marks generated.
   - **Files and edges** for the lanes: `../_shared/graph.md`. The edges are for the lanes only; risk does not use them.
2. **Heat map** (`testgap-<slug>-map.html`).
   - A recommendation block: the top five gaps by risk, one line each on why (many fixes, no coverage, the most dependents).
   - Lanes and boxes as in `../_shared/graph.md`, the highest-risk files kept when it collapses. Each box: the path, lines covered (`42 / 120`, or `no coverage`), commits and fix commits in six months, and a risk class: `wf-risk-high` for the top third of the highest risk, `wf-risk-mid` for the middle third, `wf-risk-low` for the rest. A legend for the three classes, in words as well as colour.
   - One line under the title: comment on a box to skip it ("generated", "dead code") or to say it matters.
   - The send: a comment that says skip takes that file out of step 3; one that says it matters puts its gaps first.
3. **Gaps** (`testgap-<slug>-p<n>.html`). Item cards (`../_shared/cards.md`) in risk order, prefix `g`, verdicts **Write**, **Later** and **Skip** (`g1-write`, `g1-later`, `g1-skip`), and the note field `g1-note`. One card per file with gaps, at most 15 per page. Each card:
   - the file, its risk and the numbers behind it;
   - the untested functions and branches, from the coverage JSON: a function with a zero count, a branch arm with a zero count, with their lines; with no coverage, the exported functions;
   - a test sketch in a `<pre>`, in the repo's test style: read one test file next to it or in the repo's test folder first, and follow its runner, imports and naming. Two to four cases on the untested paths, with their expected values worked out from the code;
   - the file the test goes in, by the repo's convention.
   - The recommended verdict: **Write** for the top third by risk, **Later** for the rest, **Skip** for a file a comment called generated or dead.
4. **Record.** Save it with `mcp__vc__save_skill_record` (`../_shared/record.md`): skill `testgap`, slug `<slug>`. Besides the sections: where the coverage came from (the command, or none), the date, and per gap its id, file, risk, verdict, note and sketch. Save it again after each gaps page, so a run stopped part way leaves one.
   - Then say in chat which gaps are **Write**, and that writing the tests is a separate request: the record holds the sketches to start from.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation* (`src/server/agent/prompt.md`).
- Shared parts: `../_shared/screens.md`, `resume.md`, `graph.md`, `cards.md`, `record.md`.
- Coverage JSON: istanbul's `coverage-final.json` has per file `fnMap` and `f` (function counts) and `branchMap` and `b` (branch arm counts); `coverage-summary.json` has `lines.covered` and `lines.total` per file. coverage.py's `coverage.json` has `files.<path>.summary` and `missing_lines`.
