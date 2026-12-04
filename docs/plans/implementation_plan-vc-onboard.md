# Plan: `/vc:onboard`

## Status

Planned. Not built.

## Inputs

- Roadmap row: "Role and goal, a repo map in reading order, 'got it / confused' per stop. Record: ONBOARDING.md for that person. Effort S–M."
- E1 framework on main: `skills/_shared/` (`screens.md`, `resume.md`, `cards.md`, `record.md`), `save_skill_record` / `read_skill_record`, `docs/writing-skills.md`.
- `/vc:explain` step 0 (codegraph or `rg` import edges) is the model for the map.

## Goal

A new person learns a repo in vc's pane. They give their role and goal. They get a short tour of the repo in reading order, one stop per screen, and mark each stop "got it" or "confused". The skill explains the confused ones again and ends with a record they can come back to. It edits no project file.

## What exists today

- `/vc:explain` maps one area as lanes and boxes, for a refactor. Onboard maps the whole repo for reading, so it reuses explain's graph commands, not its screens.
- `cards.md` gives item cards with a verdict and a note field, 15 per page.
- `resume.md` reads `decisions.md`, the skill record and `why` before the first screen.
- `record.md` saves `<skill>-<slug>.md` with Asked, Decided and Open.
- Decision records in `docs/decisions/` say why things are the way they are. A tour stop can link them through `mcp__vc__why`.

## The skill

`src/plugin/skills/onboard/SKILL.md`, argument-hint `[<role or goal>]`. Prefix `onboard-<slug>-`, where `<slug>` names the person or goal (`onboard-new-backend-`).

0. **Resume.** `../_shared/resume.md`: skill `onboard`, slug `<slug>`. Stops marked "got it" in the record are done; start with the confused and unseen ones.
1. **Who** (`onboard-<slug>-who.html`). One `.options` for the role (frontend, backend, full stack, reviewer, other) and a `<textarea name="goal">` for the first task they will do. A recommendation from the arguments when given.
2. **Read the repo.** In one or two Bash calls: README, CLAUDE.md or AGENTS.md, the package manifest's scripts, the top folders, and the graph from explain step 0 (codegraph when indexed, else `rg` import edges). Rank entry points: the manifest's `main` and `bin`, server and app entry files, then the files with the most dependents.
3. **Route** (`onboard-<slug>-route.html`). A map of the top folders as lanes (ids `l-…`), with the stops numbered in reading order (ids `s<k>`), at most 12 stops, picked for the role and goal. A recommendation block: why this order. The person can drag-reorder by commenting, drop a stop, or ask for one; a send fixes the route.
4. **Stops** (`onboard-<slug>-p<n>.html`). Item cards (`../_shared/cards.md`), prefix `s`, at most 6 stops per page so each has room: the files, what the stop does in two or three sentences, the 10–20 lines that matter as code, the commands to run it or its tests, and the decision records `mcp__vc__why` returns for its files. Verdicts **Got it** and **Confused** (`s1-got`, `s1-confused`), note field `s1-note` for what is unclear.
5. **Again.** For each **Confused** stop: one screen (`onboard-<slug>-s<k>-v2.html`) that answers its note another way, smaller pieces or a diagram, with the same verdicts. A second **Confused** goes to Open in the record; say so in chat.
6. **First task.** A screen that ties the goal to the stops: the files to open first, the test to run, and who or which record to ask. Plain send.
7. **Record.** `save_skill_record` (`../_shared/record.md`): skill `onboard`, slug `<slug>`. Asked: role and goal. Decided: the route with each stop's verdict. Open: stops still confused. This is the person's ONBOARDING.md for this session (see Open Questions).

## Security notes

- Read-only: no edits, no commits. Bash calls are reads (`rg`, `codegraph`, `git log`, `cat` of docs).
- Code excerpts on screens come from the working tree; no network fetch.

## Rollout

- Add `onboard` to the `USES` table in `tests/plugin/plugin.test.ts`: `["screens.md", "resume.md", "cards.md", "record.md"]`.
- Add a row to `docs/skills.md` and a line to `docs/writing-skills.md` if it lists skills.
- Roadmap page: `/vc:onboard` to Built after merge.

## Steps

1. Write `src/plugin/skills/onboard/SKILL.md` as above, with a Sources section like the other skills.
2. Add the `USES` row; run `npm run typecheck` and `npx vitest run tests/plugin`; run the smoke test with `VC_PLUGIN_SMOKE=1`.
3. Add an e2e on the `debug.e2e.ts` model: a fixture repo under `tests/fixtures/onboard-repo/` (three folders, an entry file, one decision record), canned screens in `tests/e2e/onboard-screens.ts`, and a run that picks a role, marks one stop **Confused** and checks the v2 screen and the saved record.
4. Docs: `docs/skills.md` row; screenshots with `npm run docs:screenshots` if the docs show skill screens.
5. Add `docs/plans/real-session-checks-onboard.md`: run `/vc:onboard` on vc itself as a new frontend person, and check the route, one Confused round trip, and resume in a continued session.
6. `npm run build`, then `npm run test:e2e`. Note "Built (X), with these changes" in this plan.

## Open Questions (unresolved)

1. **ONBOARDING.md: skill record or repo file?** The roadmap says ONBOARDING.md; skill records live beside `decisions.md`, not in the repo.
   Rec: save it as the skill record. On the first-task screen, offer a checkbox "Write ONBOARDING.md to the repo"; write it only when checked, uncommitted. This keeps the E1 rule that skill records stay session notes.
2. **Stop count.** 12 stops may be too many for a small repo and too few for a monorepo.
   Rec: at most 12, fewer when the graph is small; for a monorepo, ask on the Who screen which package, and tour that one.
3. **Reuse explain's map screen for the route?**
   Rec: no. Same ids and graph commands, but a numbered route, not boxes for moving. Share the graph commands by pointing to explain's step 0 for now; move them into `_shared/graph.md` only when a third skill needs them.
4. **Slug from a person's name?** Names in file names end up in records and exports.
   Rec: slug from the role and goal (`frontend-login`), never a name.
