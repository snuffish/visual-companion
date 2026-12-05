---
name: testgap
description: Find where tests are missing in vc's pane - a heat map of the files by risk (churn in the last six months times the lines without coverage), then one card per gap with its untested functions and branches and a test sketch, marked Write, Later or Skip. Reads only; writes no test. Use for /vc:testgap, "where are we missing tests?", "what should we test next in src/billing?", "show me the risky untested code".
argument-hint: "[<folder>]"
---

# /vc:testgap: where tests are missing

The arguments, when given, name an area: a folder. With none, the area is the repo. Steps 2 and 3 are screens (`../_shared/screens.md`, Opening); step 3 can take more than one page.

This skill reads and plans. It writes no test and edits no project file. Its Bash calls read (`git log`, `rg`, `codegraph`, `cat` of the coverage files), except the coverage run in step 1, which runs the repo's tests and writes only their coverage output. Writing the tests is a separate request.

## Every screen

- Follow `../_shared/screens.md`: the prefix is `testgap-<area>-`. `<area>` is the folder with `/` as `-` (`src-billing`), or `repo` for the whole repo.
- Lanes and boxes as `../_shared/graph.md` draws them: `l-<folder>` for a lane, `n-<file>` for a box (the base name without extension, with the folder added when two names clash: `n-auth-index`). Keep an id → path list in your notes.
- Gap cards are `g<k>` (`../_shared/cards.md`), `<k>` the gap's place in the risk order of the first gaps page. A gap keeps its `g<k>` in every later version and in the record.
- A `defer` or `delegate` verdict (`../_shared/screens.md`) on a gaps page leaves that page's unmarked gaps open. Go on with the rest, and list them as open in the record.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `testgap`, slug `<area>`, and `mcp__vc__why` on the area's top files. Gaps the record marks **Write** or **Skip** are decided: leave them off the gaps pages and say so. Gaps it marks **Later** come back, after the new ones.
1. **Data.** In one or two Bash calls, since each call may show an approval card:
   - **Coverage.** Use the repo's own coverage command: a script in the manifest (`coverage`, `test:coverage`, `test -- --coverage`) or one its docs or CI name. Add a reporter that writes JSON, and run it as defined otherwise: vitest `--coverage.reporter=json-summary --coverage.reporter=json` (`coverage/coverage-summary.json` and `coverage/coverage-final.json`); jest `--coverage --coverageReporters=json-summary --coverageReporters=json`; pytest `--cov --cov-report=json` (`coverage.json`). When those files are there and newer than the last commit under the area (`git log -1 --format=%ct -- <area>`), read them and run nothing.
   - **No command.** When the repo defines none, ask in chat whether to run one, and name it exactly (`npx vitest run --coverage --coverage.reporter=json-summary --coverage.reporter=json`), or go on without. Wait for the answer. Without coverage, the map shows churn only, and its recommendation block and step 4 say the map lacks coverage.
   - The keys and `path`s in coverage JSON are absolute: make them relative to the repo root, and keep the files under the area. A coverage run that fails: show its last lines in chat, and go on without coverage. When `git check-ignore` does not ignore the coverage output, say so in chat: it shows up in `git status`.
   - **Churn**, lines changed per file in the last six months: `git log --since=6.months --numstat --format= -- <area>`, summing added and deleted per path. **Commits**: `git log --since=6.months --format= --name-only -- <area>`, counted per path. **Fixes**: the commits command with `-i --grep=fix`, counted per path.
   - The files and their dependents with `../_shared/graph.md`. Source files only: leave out tests, fixtures, configs and files with no coverage entry and no churn.
   - **Risk** = churn × (1 − line coverage), line coverage from `lines.pct` (pytest: `percent_covered`) as 0 to 1, or 0 without coverage. Rank files by risk; on a tie, more fixes first, then more dependents.
2. **Heat map** (`testgap-<area>-map.html`).
   - A recommendation block: the top five gaps by risk and, per gap, why in one line (churn, fixes, dependents, coverage). Leave out a file whose header says it is generated (`Generated`, `Do not edit`, `@generated`), say you did, and still show its box.
   - One lane per folder; one box per file with risk above 0 (`../_shared/graph.md`, past 25 boxes the riskiest stay), coloured by risk scaled to the riskiest file: from neutral for 0 to a strong warm colour for the top, with text that stays readable. In each box: the path, lines covered as `covered / total` and the percentage, commits and churn in six months, and fixes when there are any. Files with risk 0 go into one `+N with no risk` box per lane.
   - A legend for the colour scale, and the six-month window with the date it starts.
   - One line under the title: comment on a box to skip it ("generated", "dead code") or to say it matters; the gaps follow from the map.
   - The send decides which files have gaps: a comment that says skip leaves that file out, and says why in the record; a comment that says it matters puts that file first among the gaps.
3. **Gaps** (`testgap-<area>-p<n>.html`). Item cards (`../_shared/cards.md`) in risk order, prefix `g`, verdicts **Write**, **Later** and **Skip** (`g1-write`, `g1-later`, `g1-skip`), the note field `g1-note`. Recommend **Write** for the top five and **Later** for the rest. Each card:
   - the file, its risk, and its coverage numbers;
   - the untested code: each function with `f[i]` 0 in `coverage-final.json` (`fnMap[i].name` and its line), and each branch with a 0 in `b[i]` (`branchMap[i].type` and line), read in the working tree so the card names the condition (`if (code.startsWith("OFF"))`). From `coverage.json` (pytest): `missing_lines`, grouped by function. With only the summary, say the card has counts only; without coverage, say so and list the file's exported functions instead;
   - a test sketch in a `<pre>`: one test per untested function or branch, in the style of the repo's tests (find one with `rg -l` for the file's base name in the test folders, and copy its imports, runner and naming);
   - the file the test goes in: the test file that already imports the file, or a new one beside the repo's other tests, named the way they are.
4. **Record.** Save it with `mcp__vc__save_skill_record` (`../_shared/record.md`): skill `testgap`, slug `<area>`. Asked: the area, the coverage command or file read (or that there was none), and the six-month window. Decided: each gap's id, file and verdict, with the sketch and the test file for **Write**, and the files skipped on the map with the comment's reason. Open: **Later** gaps and gaps left unmarked or deferred. Save it again after each gaps page.
   - Then say in chat which gaps are marked **Write**, and that writing those tests is a separate request: ask for it, and Claude writes them from the record.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__why`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation* (`src/server/agent/prompt.md`).
- Shared parts: `../_shared/screens.md`, `resume.md`, `graph.md`, `cards.md`, `record.md`.
- Coverage JSON: istanbul's `json-summary` (`{total, <path>: {lines, functions, statements, branches}}` with `total`, `covered` and `pct` each) and `json` (`{<path>: {path, fnMap, f, branchMap, b, statementMap, s}}`) reporters, written by vitest and jest; coverage.py's `coverage.json` (`files.<path>.summary.percent_covered`, `missing_lines`). The fixture's are a real vitest 5 run (`tests/fixtures/testgap-repo/coverage/`).
- Churn: `git log --numstat` prints added, deleted and path per changed file, tab-separated; `-` for binary files, which count as 0.
