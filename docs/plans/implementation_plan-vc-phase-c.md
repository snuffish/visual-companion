# vc phase C: decisions that last

**Status:** C1–C7 built and dogfooded on branch `claude/visual-companion-phase-c`, draft PR #16 (base `claude/visual-companion-roadmap-gm4702`; #15 has since merged into `main`, and its last two commits are merged in here). Record 0002 is the dogfood record. Not run here: a full Claude session (no vc token in the build container), so C5's prompt index and edit note are checked by unit tests and the bundled CLI's types, not a live turn. Open questions: user accepted every Rec.
**Inputs:** roadmap theme 3; code read at `f12d7de`.

## Goal

An approved decision stays true after the session:
- it has an identity and a history;
- it links to the code it produced;
- CI notices when a change drifts from it;
- Claude sees it before editing that code.

## What exists today

- **Record:** "Save to repo" writes `docs/decisions/NNNN-<mockup>.md` (`decision-record.ts:42-69`). Markdown only.
- **Not in the repo:** the mockup HTML, row selectors, compare URL, widths, match %. They stay in the artifact folder.
- **Contract rows** may carry a `selector` (`contract.ts:24`).
- **`checkRow`** already judges a row on a page: label text, dark or light (`compare.ts:47`).
- **`compare-approved`** log line keeps the approved `head` (`compare.ts:140`); the agreed head is not kept.
- **Picks** are keyed by screen file name; `vc decisions` prints logs, not records (`cli/decisions.ts`).
- **Edit hooks** exist for the mix gate: PreToolUse and PostToolUse on edits (`agent.ts:124-154`).

## C1. Records a machine can read

- Save to repo also writes `docs/decisions/NNNN-<slug>.json` beside the `.md`; same number, same slug.
- Also copies the mockup into `docs/decisions/NNNN-<slug>/mockup.html`, plus the `files/` it uses.
- JSON fields:
  - `id`, `topic`, `status`, `supersedes?`, `supersededBy?`, `schema: 1`
  - `pick`: the logged pick, via the A1 result-field registry
  - `rows`: contract rows with selectors
  - `compare`: URL path without origin, widths, themes, match % per pair, approved head
  - `code`: `agreedHead`, `approvedHead`, files changed between them
- `topic`: mockup stem without `-vN` (`shared/screen-versions.ts`), unless Claude names one.
- Contract gains `agreedHead`, read when its state turns `agreed`.
- The `.md` is rendered from the same object, so the two never disagree.
- Cap the mockup copy at 2 MB; above it, keep the `.md` and JSON and say the mockup was left out.
- Old `.md`-only records stay valid; tools list them as "legacy, not checked".

## C2. Supersede and revoke

- `submit_contract` gains optional `supersedes: "NNNN"`.
- Without it, an approved contract whose topic matches an active record supersedes that record.
- On Save to repo the old JSON gets `status: superseded` and `supersededBy`; its `.md` status line follows.
- Both files are rewritten in place; no other line of the old record changes.
- `vc decisions revoke NNNN --reason "…"` marks a record revoked, from a terminal.
- A card asks before vc changes an older record, once per save.

## C3. "Why is this here?"

- `vc why <path[:line] | NNNN>` prints the active records that own a file, newest first.
- A line match uses `git blame` on that line: its commit must be in the record's agreed..approved range.
- Prints: id, status, pick and recommendation (followed or not), scores, comments, mockup path, rows touching it.
- In-session tool `mcp__vc__why({path, line?})`: auto-allowed, read-only, same output as JSON.
- `prompt.md`: before changing a file that `why` names, keep to the decision, or tell the user it supersedes it.
- Picking an element in the live app to ask "why" waits for phase D (live app in the pane).

## C4. `vc check` for CI

- Runs without Claude or a token, like `vc doctor`.
- Exit 0 ok, 1 drift, 2 setup error; `--json` for tools.

**Static mode (default; no browser):**
- Validates every record: JSON schema, mockup present, supersede links point both ways.
- `--base <ref>`: files the diff changes that belong to active records.
- Each such file → a warning with the record id and what to do (re-compare, or supersede).
- On GitHub Actions, prints `::warning file=…` annotations.
- Also catches shell writes that bypassed the mix gate, since it reads the git diff.

**Live mode (`--url http://localhost:PORT`):**
- Split `compareScreen` (`compare.ts:79`) into a headless `runCompare` plus the screen and approval step.
- For each active record: shoot the committed mockup and the page path at the recorded widths and themes.
- Run `checkRow` on rows with selectors.
- Drift when a row check fails, or match drops more than `--tolerance` points below approved (default 2).
- Keeps the loopback-only URL rule (`checkCompareUrl`).
- Chrome from `VC_CHROME`, `CHROME` or the usual paths, as Compare does today.
- `--only NNNN,…` limits the records; `--fail-on warn` turns static warnings into failures.

**Docs:**
- A GitHub Actions example in `docs/guide.md`: build the app, serve it on localhost, run `vc check`.

## C5. Earlier decisions in Claude's context

- Session start: `appendPrompt` gets a compact index of active records in this repo.
- Index line: id, topic, files, one-line pick. Capped at 40 lines, newest first, with a line for the rest.
- Edit hook: when an edit touches a file an active record owns, add context once per file per session.
- Context text: "this file implements decision NNNN (…); keep to it or say it supersedes it".
- Never deny the edit.
- Check that the SDK's PreToolUse output takes `additionalContext`; else use PostToolUse.
- Skills read the JSON records instead of parsing `.md`:
  - `/vc:redesign` step 0 and step 9 (supersede);
  - `/vc:suggest` evidence step.

## C6. Records in the app

- History panel gains a Decisions tab: active, superseded and revoked records, filter by file or topic.
- A record opens its mockup and `.md` read-only; superseded ones link to what replaced them.
- The contract chip says "supersedes NNNN" before Save to repo.
- `vc decisions --records` prints the record list; plain `vc decisions` still prints the session log.

## C7. Docs and prompt

- Guide: "Decision records" section covering fields, supersede, `vc why`, `vc check` and the CI example.
- `prompt.md`: the `why` tool, the edit-hook context, `supersedes` on `submit_contract`.
- Screenshot check for the Decisions tab and the chip, as CLAUDE.md asks.

## Rollout

- One commit or small set per item, in order C1 → C7.
- Each green on `npm run typecheck`, `npm test`, build + `test:e2e`.
- `vc check` live mode gets an e2e test against a fixture app served on localhost.
- Dogfood: save a record for one vc screen; run `vc check --base main` and live mode against `vc --dev`.

## Steps

1. C1: `agreedHead` on contracts; JSON record, mockup copy, shared renderer for `.md` and JSON.
2. C2: `supersedes` input, topic match, old-record rewrite behind a card, `vc decisions revoke`.
3. C3: record index loader, `vc why`, `mcp__vc__why` tool, prompt rule.
4. C4a: `vc check` static mode with `--base`, annotations, `--json`.
5. C4b: split `compareScreen`; `vc check --url` with rows and tolerance; fixture e2e.
6. C5: session-start index in `appendPrompt`; edit-hook context; skills read JSON.
7. C6: Decisions tab in History, chip text, `vc decisions --records`.
8. C7: guide section, CI example, prompt, screenshots.

## Open Questions (unresolved)

1. Branch: stack on PR #15's branch, or wait for it to merge? Rec: new branch off `claude/visual-companion-roadmap-gm4702`, its own draft PR based on it.
2. Commit the mockup HTML into the repo? Rec: yes; live checks need it, and a 2 MB cap keeps it small.
3. Records for plain picks (`/vc:suggest`, refactor plans), not only approved builds? Rec: not in C; their code link is fuzzy. Revisit after C.
4. Should static `vc check` fail CI by default? Rec: no, warn; `--fail-on warn` opts in.
5. Pixel tolerance default? Rec: 2 points below the approved match, per width and theme.
6. Auto-supersede by topic, or only when Claude passes `supersedes`? Rec: auto by topic, behind the confirmation card.

## Adjustments made while building

- **C1 `code.files`:** not `git diff agreedHead..approvedHead`. At approval the build is usually not committed yet (the user commits it with the record), so that range is often empty. The list is the files of the branch's own commits since `agreedHead` (`git log --first-parent --no-merges`, so a branch merged in meanwhile does not count; the dogfood showed a plain `git diff <agreedHead>` picking up all of #15's merge) plus uncommitted changes, joined with the files Claude's edit tools wrote while the contract was open (the PostToolUse hook now passes the file), minus `docs/decisions/`.
- **C1 mockup copy:** `mockup.html` is the fragment exactly as Claude wrote it, not a wrapped page. `vc check --url` wraps it in the frame CSS and runtime from `dist/runtime`, as the app does, so the match is comparable with the approved one.
- **C3 line rule:** a line belongs to a record when git blame's commit is after `agreedHead` and at or before the commit that added the record's JSON (any commit, or an uncommitted line, while the record is not committed). `approvedHead` is too early an upper bound for the same reason as above.
- **C5 index order:** an index line lists code files before docs, tests and images, so the three it shows say where the decision lives.
- **C6 chip hint:** the repository is looked up only when a contract reaches Approved unsaved (or the Decisions tab opens), not at Hub start: a git process at start made an existing `vc show` test race.
- **Dogfood without `vc --dev`:** `vc` needs the token file before it listens, so the stand-in app was the real `AppServer` and web build on canned data (as `docs:screenshots` and the e2e harness run it), and the record came from the real Save to repo flow driven by a script.
- **C3 "rows touching it":** rows have no file link, so `why` lists rows whose label or selector name (`#id`, `.class`, attribute value) appears in the file, or in the line asked about.
