# vc phase E1: a shared skill framework, then /vc:debug

**Status:** built. On main (#22, squash `ce3d7e8`, merged at `d3c4fc1`): E1.0, E1.1, E1.2, and E1.3 `suggest`, `redesign`, `explain`. In #25: E1.3 `triage`, E1.4 `/vc:debug`, docs. The checks under "Still open" need a real model session. User accepted every Rec. PR base main. Branch `claude/visual-companion-phase-e1` off main (`ce6599a`, phases A–D).
**Inputs:** roadmap theme 6 and the skills ranking; the four skills in `src/plugin/skills/` read at `ce6599a`.

## Goal

- A new `/vc:` skill is mostly its own steps; screen rules, resume and record come from shared parts.
- The four skills lose their repeated text and behave as before.
- `/vc:debug` ships as the first skill built on the framework.

## What exists today

- **Four skills:** `suggest` (57 lines), `explain` (51), `redesign` (37), `triage` (64 plus `card.md`, 76). Loaded as the bundled plugin (`agent.ts:244`, `skipMcpDiscovery`).
- **Already shared:** the app prompt (`prompt.md`). Skills cite its sections in *italics*, and `tests/plugin/plugin.test.ts` checks that every cited heading and `mcp__vc__*` tool is real.
- **Repeated in two to four skills, worded differently each time:**
  - the opening: no arguments, so ask in chat and wait; one screen per step; nothing moves on before Send;
  - "The markup … is in the app prompt; follow it; this skill does not repeat it";
  - screen file names start `<skill>-<slug>-`, so `decisions.md` shows what each pick was for; ids stay the same across versions;
  - a `defer` or `delegate` verdict leaves the question open, it is listed in chat, and nothing that depends on it is built;
  - **Resume:** read `decisions.md` ("beside `results.jsonl`, one folder above the screens folder") and the skill's own record, then skip what is decided;
  - **Mix:** the `mix` / `mixSeen` / `-v2` / `skip_combined_mockup` paragraph (suggest step 4, redesign step 4), almost word for word;
  - **Item cards:** one `.options` per item with values prefixed by the item id (`m1-do`, `t3-fix`), a note field, and the recommended choice marked (explain step 3, triage `card.md`);
  - **Record:** a Markdown file written beside `decisions.md` (`refactor-<slug>.md`, `triage-<pr>.md`). Its path is worked out by hand, it is written with the Write tool (an approval card), and History, the export and `decisions.md` never show it.
- **Test:** `plugin.test.ts` reads every folder in `skills/` as a skill with a `SKILL.md`.

## E1.0 Spike (an hour, first)

- Does Claude Code list a folder under `skills/` that has no `SKILL.md` (`_shared/`) as a skill, or warn about it?
- Can a skill's text point at `../_shared/screens.md`, and does Claude read it there? `triage` already points at `card.md` beside it, and `<this skill's folder>` is how it names its own folder.
- Fallback if `_shared/` shows up as a skill or cannot be read: put the parts in the app prompt as new sections, cited in italics like today. They then cost prompt tokens in every session.
- Record the answers here.

### Answers (E1.0, run 2026-12-04)

Claude Code 2.1.337, the Agent SDK's `query()` with the bundled plugin (`skipMcpDiscovery`), a copy of `src/plugin` with `skills/_shared/screens.md` added, `supportedCommands()` read as in `tests/plugin/plugin-load.test.ts`, and `--debug-file` on.

- **`_shared/` is not a skill.** The command list holds `vc:explain`, `vc:redesign`, `vc:suggest`, `vc:triage` and nothing for `_shared`. The debug log shows the plugin's `skills/` folder scanned and no warning or error about the folder without a `SKILL.md`.
- **The path resolves.** When a skill runs, the CLI puts "Base directory for this skill: <folder>" above its text (the string is in the 2.1.337 binary), so `../_shared/screens.md` names one absolute file, as `card.md` beside triage's `SKILL.md` does today.
- **Decision: `_shared/` files.** The fallback (app prompt sections) is not needed.
- **Still open (no model session here: no token in this container):**
  - that Claude reads `../_shared/<part>.md` when a skill tells it to, in a real session;
  - whether that Read shows an approval card in vc. The plugin folder is outside the project, as `triage/card.md` is today, so it is no new card if it does.
  - `tests/plugin/plugin-load.test.ts` (`VC_PLUGIN_SMOKE=1`) now also checks that no `_shared` command is listed; run it where `claude` and the token file are.

## E1.1 Shared parts (`src/plugin/skills/_shared/`)

Short reference files a skill points to by name. Each says what it covers and adds no rule that is not in a skill today.

- `screens.md`, **Every screen**:
  - the opening rule (ask if no argument, one screen per step, wait for Send);
  - file names `<skill>-<slug>-<step>.html`;
  - stable ids: slugs, unique, kept across versions;
  - one decision per `.options` container; choices come back as one flat list;
  - the four-line how-to above the recommendation, when a screen has criteria or parts;
  - `defer` and `delegate`.
- `resume.md`, **Resume**: read `decisions.md` and the skill's record (E1.2 `read_skill_record`), call `mcp__vc__why` on the files the skill touches, skip what is decided, and say what was skipped.
- `mix.md`, **Mixed picks**: the shared mix paragraph, once.
- `cards.md`, **Item cards**: one card per item for verdicts on a list (moves, threads, hypotheses, fixes).
  - Ids `<p><k>`; values `<p><k>-<verdict>`; a `<p><k>-note` field; the recommended verdict marked.
  - At most 15 cards per screen, so pages stay under the 50-entry `CAPS`.
  - A card with no pick takes the recommended verdict, said in chat.
- `record.md`, **Record**: when and what to write with `mcp__vc__save_skill_record` (E1.2).
  - Sections: what was asked, what was decided, what is open, each with its screen file names.
  - Items keep their `<p><k>` ids, so a later run can resume.
- `triage/card.md` stays triage's own and points to `cards.md` for the shared part.

### Built (E1.1), with these changes

- The five parts are in `src/plugin/skills/_shared/`. Each opens with `# <Part>` and a `Covers:` line, and its sentences come from the skills as they are today, with `<skill>`, `<slug>`, `<p>` and `<k>` for the parts that differ per skill. Where the skills word the same rule differently, the part takes one wording:
  - `screens.md`: the opening from `redesign` (it adds "do not stack two steps on one screen"); file names and ids from `explain`; one decision per screen and the how-to from `suggest`; `defer` / `delegate` from `redesign`.
  - `mix.md`: `suggest` step 4, with `redesign`'s "before anything else" and "(no new `mix`)".
  - `cards.md`: `explain` step 3 (own `.options`, flat values, note field) and `triage/card.md` (ids kept across `-v2`, 15 cards per page, no pick takes the recommended one).
  - `resume.md`: `redesign` step 0 and `suggest` step 0, plus `read_skill_record` (E1.2).
  - `record.md`: new text for the E1.2 tool; the sections are the plan's.
- `screens.md` holds the "markup … is in the app prompt" line once. Skills keep their own `## Sources`.
- `triage/card.md` is unchanged in E1.1: it moves onto `cards.md` with `triage` in E1.3, so its text is not in two places in between.
- `plugin.test.ts`: `_shared` is not read as a skill; it has no `SKILL.md`; every `../_shared/<part>.md` a skill or part names exists; every *italic* in a part is a prompt heading. The check that every `mcp__vc__*` name in `_shared/` is a real tool comes in E1.2, when `save_skill_record` and `read_skill_record` exist.

## E1.2 Record tools

- `mcp__vc__save_skill_record({skill, slug, markdown})`:
  - writes `<skill>-<slug>.md` beside `decisions.md`, so the skill no longer works out the path;
  - overwrites an earlier run's file for the same skill and slug;
  - appends a `skill-record` line to `results.jsonl` (`skill`, `slug`, `path`, `head`, `timestamp`);
  - allowed without a card, like the other vc tools (`AUTO_ALLOWED_TOOLS`, source `sdk`);
  - limits: `skill` and `slug` are `[a-z0-9-]{1,40}`; `markdown` at most 64 KB; never a path from the caller.
- `mcp__vc__read_skill_record({skill, slug})`: the latest record for that pair, from this session or a session it continues (C's lineage), or `{found: false}`. This is what Resume reads.
- `decisions.md`: a **Records** list (skill, slug, file, when). The export copies each record under its screens. History shows them in the Decisions tab beside decision records.
- These stay apart from `docs/decisions/` records: those are repository files the user commits (phase C), while skill records are session notes.

### Built (E1.2), with these changes

- `src/server/decisions/skill-records.ts` (save, read, the session's records) and `skill-record-lines.ts` (the `skill-record` line, shared with `decisions.ts` without an import cycle). The tools are in `show-screen.ts` beside the others, present whenever the session has its files, and in `AUTO_ALLOWED_TOOLS`.
- `save_skill_record` returns `{status: "saved" | "replaced", file}`; it rewrites `decisions.md` at once, so the Records list is current without a screen send. The `results.jsonl` line also carries `session` (stamped like every line), which is how a continued session finds it.
- `read_skill_record` returns `{found: true, file, saved, head, markdown}`. It reads the lines `main.ts` already inherits from the runs this session continues (`files.inherited`) and this run's own lines of the same sessions, so a record of another session in the same folder is not read. A line whose `path` is not `<skill>-<slug>.md` directly in a `.visual-companion/<run>/` folder is ignored.
- `decisions.md`: a `## Records` section after the picks, only when there is a record: `- **<skill>** \`<slug>\`: \`<file>\`, <ISO time>`, the file relative to the folder (`../<run>/…` for an earlier run's).
- Export: one "Skill record" section per record after the screens and contracts, its Markdown as escaped text in a `<pre>` (nothing in it is rendered as HTML).
- History, Decisions tab: a "Skill records in this session" group under the repository's records, with a `/vc:<skill>` badge. `open-record` takes the id `skill:<skill>/<slug>`; the `records` message gains `skillRecords`. The filter also matches skill, slug and file. When the repository has no record, the newest skill record opens.
- The e2e for the Records list is in `tests/e2e/decisions.e2e.ts` (records saved by the server, not by a skill run); screenshot checked.

## E1.3 Move the four skills onto the parts

- Each `SKILL.md` keeps its frontmatter, its own steps and Sources. Repeated text is replaced by "Follow `../_shared/<part>.md`".
- `explain` step 5 and `triage` step 11 write their records with `save_skill_record`. `triage` step 0 and `redesign` step 0 resume with `read_skill_record`. `suggest` and `redesign` take `mix.md`.
- No behaviour change, checked by:
  - the existing e2e and runtime tests (`tests/runtime/runtime.test.ts` "triage card");
  - one scripted run per skill against the stand-in CLI, which shows its first screen with the same file name and markup as before.

### Built (E1.3), with these changes

- One commit per skill: `suggest`, `redesign`, `explain`, `triage` (with `card.md`). Each removed sentence is in a part, as the skill had it (the diff of each commit shows it go). What each skill keeps is its own text, with a pointer and its own names: the file-name prefix, the `<slug>`, the card prefix and verdicts, the record's skill and slug.
- Two skills did not fit the parts as E1.1 wrote them, so the parts changed, not the skills:
  - File names: `suggest` uses `suggest-<slug>.html` and `redesign` the page's slug (`settings-pains.html`), not `<skill>-<slug>-<step>.html`. `screens.md` now says "the skill's prefix", and each skill names its own. No screen file name changes.
  - `triage` cards have a reply field `t<k>-text`, not `t<k>-note`: `cards.md` takes "unless the skill names its own field".
  - `resume.md` calls `why` only when the skill names the files it touches (`triage` does not know them before its fetch).
- Changes in behaviour that the move brings, on purpose (the plan's):
  - `explain` saves its plan with `save_skill_record` as `explain-<slug>.md`, not `refactor-<slug>.md` written with the Write tool. `triage` saves `triage-<pr>.md` the same way (same name).
  - `redesign` and `triage` resume through `read_skill_record`, so they also find a record an earlier run of a continued session saved. `redesign` saves no record yet, so it finds none.
  - Rules a part holds now reach the skills that lacked them: "do not stack two steps on one screen" (was `redesign`'s only); `explain`'s move cards get the 15-cards cap and "no pick takes the recommended one" (were `triage`'s).
  - `redesign`'s how-to now reads as `suggest`'s ("take a part from another option with its "Use this …" button" for "mix by hovering a part … and pressing its "Use this …" button"): the same steps.
- `suggest` keeps its own Frame step (`decisions.md` only): it does not take `resume.md`, which would add `read_skill_record` and `why` calls it does not make today.
- Checks: the existing e2e and runtime tests ("triage card" included) pass unchanged. `plugin.test.ts` now checks that each skill names the parts it relies on, and that every `../_shared/` name in any of a skill's `.md` files exists.
- **Not done: the scripted run per skill against the stand-in CLI.** The stand-in plays a fixed script and never reads `SKILL.md`, so its first screen would be whatever the script says: it cannot show that a skill behaves as before. That check needs a model session; it is open (see E1.0).

## E1.4 `/vc:debug`

Evidence board, hypotheses scored on likelihood and the cost of testing them, a probe plan, a results board that loops, then fix options. It edits no project file except approved probes, which are removed again.

0. **Resume** (`resume.md`). A `debug-<slug>` record lists hypotheses already ruled out with their evidence: they do not come back, unless new evidence reopens one.
1. **Evidence** (`debug-<slug>-evidence.html`).
   - The symptom in one line; how to reproduce it (or "not reproduced"); the error text; the recent commits on the files involved (`git log -n 10 -- <files>`); relevant log lines.
   - Each fact is a box with an id (`e1` …), so the user can comment "not true" or add context. A field takes facts the user knows.
   - Read-only commands only, before this screen.
2. **Hypotheses** (`debug-<slug>-hypotheses.html`). Two to six item cards (`cards.md`, prefix `h`):
   - each with its cause in one line, the evidence for and against (box ids), and a probe that would settle it;
   - `data-criteria="Likelihood, Test cost"`;
   - verdicts **Probe**, **Rule out**, **Not sure**;
   - the recommendation: probe the likeliest cheap one first, with `data-confidence` (D6).
3. **Probe plan** (`debug-<slug>-probes.html`). One card per hypothesis picked **Probe** (prefix `p`):
   - the exact command, or the temporary log line and the file it goes in;
   - verdicts **Run**, **Change**, **Skip**.
   - Sending this screen approves exactly what it shows: commands run as shown, and a temporary edit goes in with a `vc-debug` marker comment.
4. **Results** (`debug-<slug>-results.html`, `wait: false`).
   - Kept current with `update_screen` while the probes run: each probe's output (the first 40 lines) and what it shows, and each hypothesis marked confirmed, ruled out or open.
   - When the probes are done: remove every `vc-debug` line, run `git diff` to show they are gone, and only then ask.
   - Send: confirmed goes to step 5; all ruled out goes back to step 2 with the new evidence.
5. **Fix options** (`debug-<slug>-fix.html`). Option cards as in `suggest`:
   - two to four fixes, each with a regression test that would have caught the bug;
   - the recommendation, and `mix.md` when the fixes are built from parts.
6. **Record** (`save_skill_record`): the symptom, the cause and the evidence for it, the hypotheses ruled out and why, the fix picked and its test, and what is still open.
7. **Go on**, as in `suggest`: inside a task, fix it with the pick; asked on its own, give the next steps and stop.

- Uses: `show_screen`, `update_screen`, `why` (a cause in code a decision record owns is named on its card), `save_skill_record`, `read_skill_record`.
- Never: run a probe that was not on the sent probe screen; leave a `vc-debug` line in the tree; edit a project file before step 5's pick.

### Built (E1.4), with these changes

- `src/plugin/skills/debug/SKILL.md`, on `screens.md`, `resume.md`, `cards.md`, `mix.md` and `record.md`, with the steps above.
- **Scores are two sliders per card, not `data-criteria`.** `data-criteria` on a card's `.options` gives each *verdict* a rating row ("Likelihood for Rule out"), which says nothing about the hypothesis. Each card has `h<k>-likelihood` and `h<k>-cost` (1 to 5), set to Claude's estimate; they come back in `sliders`. Six cards stay under the 50 entries: six picks, six notes, twelve sliders.
- Verdict values are `h<k>-probe`, `h<k>-ruleout`, `h<k>-unsure`; probes `p<k>-run`, `p<k>-change`, `p<k>-skip`, a probe keeping its hypothesis's number. Step 4's ask is one `.options` with `results-fix` and `results-again`.
- The evidence screen has a `facts` field and fact boxes `<div class="wf-fact" id="e<k>">`; a fact the user says is wrong leaves the evidence.
- Fixture: `tests/fixtures/debug-bug/` (an off-by-one in `cart.js`, `cart.test.mjs` fails). `tests/e2e/debug.e2e.ts` puts it in a fresh repository with the bug in its last commit, runs the step 1 read-only commands, shows the evidence screen in the skill's markup (`tests/e2e/debug-screens.ts`), comments on `e2` and adds a fact, then the hypotheses screen (picks, a note, a slider), then saves and reads the record. It checks the project is unchanged throughout.
- **The e2e plays Claude's part from a script.** There is no model here, so it shows that the skill's markup works in the real pane (ids, comments, fields, per-card picks, sliders, confidence) and that the record round-trips, not that Claude follows the steps.
- `plugin.test.ts`: `debug` in the `USES` table, and every skill folder must be in it. `plugin-load.test.ts` also expects `vc:debug`; the E1.0 spike script, run on `src/plugin`, lists `vc:debug`, `vc:explain`, `vc:redesign`, `vc:suggest`, `vc:triage` and no `_shared`.

### Built (docs)

- `docs/skills.md`: the `/vc:debug` row and section (two screenshots), records and resume in "How the skills work", the record files in the table (`explain-<area>.md` for `refactor-<area>.md`).
- `docs/writing-skills.md`: the parts, the record tools and the checks; linked from the README and the skills page.
- `docs/guide.md`: `/vc:debug` in the skills list, the Records list in `decisions.md`, skill records in the Decisions tab.
- `scripts/screenshots.ts`: stages `skill-debug` and `skill-debug-hypotheses`; the `decisions` stage now has a skill record, so `docs/images/decisions.png` shows the new group. Only those three images were regenerated (`ONLY=…`); the others are unchanged.
- The roadmap page is not in this repository (the plan's input "roadmap theme 6" lives outside it), so it is not updated here.

## Still open (needs a real model session)

No API token in the container this was built in, so these were not run. `real-session-checks-e1.md` is the script to run them, with a results table.

1. Claude reads `../_shared/<part>.md` when a skill points to it, and follows it (E1.0).
2. Whether that Read of the plugin folder shows an approval card in vc (as `triage/card.md` may today).
3. Each moved skill behaves as before: first screen, file name and markup (E1.3's scripted-run check, replaced by text checks).
4. `/vc:debug` end to end: Claude runs only read-only commands before the evidence screen, runs only the sent probes, removes every `vc-debug` line, and saves the record.
5. `VC_PLUGIN_SMOKE=1` `plugin-load.test.ts` with the token file (the same listing was checked here with a placeholder token, which is enough for `supportedCommands`).

## Security notes

- The record tools take a skill and slug, never a path: they write only into the session folder.
- Probe commands still go through the normal permission cards. The probe screen is the user's consent to the plan, not a way around the cards.

## Rollout

- One commit or small set per item: E1.0 → E1.1 → E1.2 → E1.3 (one skill per commit) → E1.4 → docs.
- Each green on `npm run typecheck`, `npm test`, build + `test:e2e`.
- `plugin.test.ts`:
  - `_shared/` is not a skill, and every `../_shared/*.md` a skill names exists;
  - every `mcp__vc__*` name in `_shared/` is a real tool.
- Unit tests:
  - `save_skill_record`: names, size cap, overwrite, the log line;
  - `read_skill_record` across a continued session;
  - the `decisions.md` Records list and the export.
- e2e: `/vc:debug` against the stand-in CLI on a fixture bug, through to the evidence screen; the Records list in the Decisions tab.
- Screenshot check for the Records list and the debug screens in the guide, as CLAUDE.md asks.
- Docs: a skills page section on `/vc:debug`; a short "Writing a vc skill" page on the parts and tools.

## Steps

1. E1.0: spike `_shared/` loading and relative reads; record the answers; pick the fallback if needed.
2. E1.1: write `_shared/screens.md`, `resume.md`, `mix.md`, `cards.md`, `record.md` from the four skills' text.
3. E1.2: `save_skill_record`, `read_skill_record`, results line, `decisions.md` Records, export, Decisions tab.
4. E1.3: move `suggest`, `redesign`, `explain`, `triage` onto the parts, one commit each, with the checks named above.
5. E1.4: `/vc:debug` SKILL.md, fixture bug, e2e to the evidence screen.
6. Tests in `plugin.test.ts`, docs, guide screenshots; update the roadmap page.

## Open Questions (unresolved)

1. Shared parts as `_shared/` files read on demand, or as app prompt sections? Rec: files; prompt sections cost tokens in every session, skill or not. Use sections only if the spike fails.
2. Should skill records be committed to the repo like decision records? Rec: no; they are session notes. A finding worth keeping goes through `submit_contract` and Save to repo as today.
3. May `/vc:debug` add temporary log lines to project files? Rec: yes, only as sent on the probe screen and marked `vc-debug`, and removed before the results ask; without that it cannot debug much.
4. Change the wording of the four skills while moving them? Rec: no; move text as it is, so a change in behaviour shows up as a diff in `_shared/`, not hidden in a rewrite.
5. Next skill after `/vc:debug`? Rec: `/vc:onboard`; it is the smallest, and tests the framework on a skill that decides nothing.

## After E1

- `/vc:redesign` now saves `redesign-<page>.md` with `save_skill_record` (step 9, and after each sent step through `record.md`), so its Resume finds something. E1.3 had it read a record it never saved.
- `real-session-checks-e1.md`: the checks above as a script, the same shape as `real-session-checks-d4-d7.md`.
