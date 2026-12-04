---
name: onboard
description: Onboard a new person to this repo in vc's pane - their role and goal, a route through the repo in reading order, one card per stop marked "got it" or "confused", confused stops explained again, then the first task and a record to come back to. Edits no project file unless the person asks for ONBOARDING.md. Use for /vc:onboard, "I'm new here", "give me a tour of this repo", "where do I start in this codebase?".
argument-hint: "[<role or goal>]"
---

# /vc:onboard: a tour of the repo in reading order

The arguments, when given, name the person's role or goal ("frontend, fix the login form"). With none, start at step 1: its screen asks both. Steps 1, 3, 4, 5 and 6 are screens (`../_shared/screens.md`, Opening); step 4 can take more than one page, and step 5 one screen per confused stop.

This skill reads and explains. It edits no project file, and its Bash calls only read (`rg`, `codegraph`, `git log`, `cat` of docs and manifests). The one exception is step 7: `ONBOARDING.md`, only when the person turns it on in step 6.

## Every screen

- Follow `../_shared/screens.md`: the prefix is `onboard-<slug>-`. `<slug>` names the role and goal in a few words (`frontend-login`, `backend-billing`), never a person's name: file names end up in records and exports. Before step 1 sends, use the role from the arguments (`onboard-new-who.html` when there is none); keep the slug the step 1 send gives for every later file.
- Ids: `l-<slug>` for a lane (a top folder), `s<k>` for a stop. `<k>` is the stop's number on the first route screen and never changes, also when the person reorders, drops or adds stops: the reading order is the route's rank, not the number. A stop added on the route screen gets the next free `s<k>`.
- A `defer` or `delegate` verdict (`../_shared/screens.md`) on a stops page leaves that page's unmarked stops unseen. Go on with the rest, and list them as open in the record.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `onboard`, slug `<slug>`. When the arguments give no role, look for records with `mcp__vc__read_skill_record` only after step 1 names the slug. Stops the record marks **Got it** are done: leave them off the stop pages. Start with the ones it marks **Confused**, then the unseen ones. Say which you skipped.
1. **Who** (`onboard-<slug>-who.html`).
   - One `.options` for the role: **Frontend**, **Backend**, **Full stack**, **Reviewer**, **Other** (`role-frontend`, `role-backend`, `role-fullstack`, `role-reviewer`, `role-other`). When the arguments name a role, mark it recommended (*Every option screen carries a recommendation*); with none, recommend the role the repo's code is mostly for, at `data-confidence="low"`.
   - A `<textarea name="goal">` for the first task they will do, filled in from the arguments when they give one.
   - A monorepo (workspaces in the manifest, or several `package.json`, `go.mod` or `Cargo.toml` one level down): a `<select name="package">` with each package and **The whole repo**. The tour then covers the package picked.
2. **Read the repo.** In one or two Bash calls, since each call may show an approval card:
   - `README.md`, `CLAUDE.md` or `AGENTS.md`, `CONTRIBUTING.md`; the manifest's `main`, `bin` and scripts; the top folders (`git ls-files | cut -d/ -f1-2 | sort | uniq -c`).
   - The import graph, with the commands of `/vc:explain` step 0 (`../explain/SKILL.md`): codegraph when a `.codegraph/` index is there, else the `rg` import edges; files alone when neither gives edges, and say so.
   - Rank the entry points: the manifest's `main` and `bin`, the server and app entry files, then the files with the most dependents. Then pick the stops for the role and goal: at most 12, fewer when the graph is small (about one stop per 10 source files, at least 3).
3. **Route** (`onboard-<slug>-route.html`).
   - A recommendation block: why this order, in two or three sentences, for this role and goal.
   - A map: one lane per top folder (`<section id="l-…">`), and each stop as a box in its lane (`<div id="s<k>">`) with its number, its files and one line on what it is. Follow the diagram rule in *Markup*. Lanes with no stop show only their name.
   - The reading order as a rank list: `<ol data-rank="route">` with one `<li data-item="s<k>">` per stop. The person drags it to reorder.
   - A `<textarea name="add">` for stops to add ("how auth works").
   - One line under the title: drag the list to change the order; comment on a stop to drop it or ask about it; add stops below.
   - The send fixes the route: the order is `ranks.route`; a comment that says drop removes that stop; each line of `add` becomes a stop with the next free id.
4. **Stops** (`onboard-<slug>-p<n>.html`). Item cards (`../_shared/cards.md`) in route order, prefix `s`, at most 6 per page so each has room. Verdicts **Got it** and **Confused** (`s1-got`, `s1-confused`), and the note field `s1-note` for what is unclear. Each card:
   - the stop's number and files, and what it does in two or three sentences, for this role;
   - the 10 to 20 lines that matter, as `<pre>` with the path and line numbers, read from the working tree;
   - the commands that run it or its tests, from the manifest's scripts;
   - the decision records `mcp__vc__why` returns for its files: number, topic and pick, one line each. None: leave the line out.
   - Unlike `../_shared/cards.md`, mark no verdict recommended, and a card with no pick is unseen, not **Got it**: only the person knows what they understood. One recommendation block per page instead: which stop to read most closely, and why.
5. **Again.** For each **Confused** stop, one screen (`onboard-<slug>-s<k>-v2.html`) that answers its note another way: smaller pieces, a diagram, or one example traced through the code. The same card id `s<k>` and verdicts, and a new note. A second **Confused** goes to Open in the record; say so in chat, with the file and line to ask about.
6. **First task** (`onboard-<slug>-task.html`). Ties the goal to the stops: the files to open first (with their stop ids), the test to run, and who or which decision record to ask, from `git log -n 5 --format='%an %s' -- <files>` and `mcp__vc__why`. A toggle, off: `<input type="checkbox" role="switch" name="write-onboarding">` labelled "Also write ONBOARDING.md to the repo". Plain send.
7. **Record.** Save it with `mcp__vc__save_skill_record` (`../_shared/record.md`): skill `onboard`, slug `<slug>`. Asked: the role, the package and the goal. Decided: the route in reading order, each stop's id, files and verdict. Open: stops still **Confused**, with their notes, and unseen stops. Besides the sections: the first task's files and test. Save it again after each stops page and each **Again** screen, so a tour stopped part way leaves one too.
   - With `write-onboarding` `"true"` only: write the same Markdown to `ONBOARDING.md` at the repo root (or the package's root), with the Write tool, and do not commit it. Say in chat that it is uncommitted. If the file exists, show the person the diff in chat and ask before you replace it.
   - Then say in chat what was covered and what is open.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__why`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Decision records* (`src/server/agent/prompt.md`).
- Shared parts: `../_shared/screens.md`, `resume.md`, `cards.md`, `record.md`.
- Graph commands: `/vc:explain` step 0 (`../explain/SKILL.md`).
- Rank lists and toggles in `ranks` and `fields`: `src/runtime/inputs.ts`, `ranks` and `fields`.
