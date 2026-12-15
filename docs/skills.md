# Skills

vc loads its own plugin, `vc`, into every session it starts, so these commands exist only in vc. Type `/vc:` in the composer to see them. If the plugin does not load, vc prints a warning in the terminal it was started from, and the `/vc:` commands are missing.

| Command | Use it for | Ends with | Edits project files |
| --- | --- | --- | --- |
| [`/vc:redesign <page>`](#vcredesign) | Reworking one page, route or component | An approved build and a decision record | Yes, in the build step |
| [`/vc:explain <area>`](#vcexplain) | Seeing how a folder hangs together and planning moves | A refactor plan | No |
| [`/vc:triage [<PR>]`](#vctriage) | Answering a GitHub pull request's review threads | Posted replies, resolved fixed threads | Only the fixes you agree to |
| [`/vc:suggest <question>`](#vcsuggest) | An open "how should I do X?" | Your pick, then the task goes on | Not before you pick |
| [`/vc:debug <symptom>`](#vcdebug) | Finding a bug's cause before fixing it | The cause, a fix you picked and its regression test | Only the probes you send, removed again; then the fix |
| [`/vc:onboard [<role or goal>]`](#vconboard) | Learning a repo you are new to | A route you marked stop by stop, and your first task | No, unless you ask for `ONBOARDING.md` |
| [`/vc:testgap [<folder>]`](#vctestgap) | Finding where tests are missing | Gaps you marked Write, Later or Skip, each with a test sketch | No |
| [`/vc:postmortem <incident>`](#vcpostmortem) | Writing up an incident, blameless | A timeline, the causes you weighed, and actions with owners | No |
| [`/vc:upgrade [<package>]`](#vcupgrade) | Bringing outdated dependencies up to date | Upgraded batches with green checks, and a record of what you pinned | Only the install commands on the plan you send |
| [`/vc:schema [<area or table>]`](#vcschema) | Seeing the data model and planning a change to it | Changes you marked Do, Change or Drop, each with draft migration SQL and its risk | No, and it runs no migration |
| [`/vc:circuit [new [<folder>] \| <sheet, .kicad_pro or .net file>]`](#vccircuit) | Designing a new KiCad schematic, or checking one before you order the board | A new KiCad project folder whose netlist matches the agreed map; or findings you marked Do, Change or Drop | Create: a new folder only |
| [`/vc:perf <command>`](#vcperf) | Finding why a command, test or local URL is slow | A flame graph, ideas you marked, and the tries you kept with their gain | Only the diffs you mark Try; nothing committed |
| [`/vc:api <route or resource>`](#vcapi) | Changing an HTTP API: paths, shapes, status codes | An agreed contract, and the build checked against it request by request | Yes, after the contract is agreed |

The images on this page come from `npm run docs:screenshots`, which runs the real app on canned data.

## How the skills work

Every skill follows the same pattern as any other screen in vc (see [Screens](guide.md#screens)):

- **One screen per step.** Each step is a screen in the pane, and Claude waits for your **Send** before the next one. It never puts two steps on one screen.
- **A recommendation on top.** Every screen that asks you to choose opens with Claude's pick and its cost, and tags that option **Recommended**. Picking another one is fine; `decisions.md` records whether you followed it.
- **Defer and Ask someone else.** The menu next to **Send** leaves a question open. Claude lists it in chat as open, builds nothing that depends on it, and goes on with the rest.
- **Your message counts.** The note beside **Send**, comments and drawings count as much as a chat message.
- **Named screens.** Each skill starts its screen file names with what they are about (`settings-pains.html`, `explain-server-map.html`, `triage-42-p1.html`, `suggest-cart-totals.html`, `debug-cart-total-evidence.html`, `onboard-frontend-cart-tax-route.html`, `testgap-src-map.html`, `upgrade-plan-run.html`, `schema-all-map.html`, `circuit-board-map.html`, `perf-report-flame.html`), so `decisions.md` shows which page, area, PR, decision, bug, tour, folder, upgrade, data model, board or slow path each pick was for.
- **A record of the run.** `/vc:redesign`, `/vc:explain`, `/vc:triage`, `/vc:debug`, `/vc:onboard`, `/vc:testgap`, `/vc:postmortem`, `/vc:upgrade`, `/vc:schema`, `/vc:circuit`, `/vc:perf` and `/vc:api` end by saving a short note, `<skill>-<slug>.md` beside `decisions.md`: what you asked, what was decided and what is open. `decisions.md` lists these under **Records**, the export copies them after the screens, and **History**'s Decisions tab shows them under the repository's records. They are session notes, never written into the project.
- **Run it again to resume.** `/vc:redesign`, `/vc:triage`, `/vc:debug`, `/vc:onboard`, `/vc:testgap`, `/vc:postmortem`, `/vc:upgrade`, `/vc:schema`, `/vc:circuit`, `/vc:perf` and `/vc:api` read `decisions.md` and their own record first, also from an earlier vc run of the same session, and skip what is already decided; `/vc:suggest` reads `decisions.md`. Claude says what it skipped.
- **Mixed picks are shown first.** When you take a part from another option, press **Show combined** on your pick before you send and Claude goes straight on; otherwise it shows the combination before it builds anything. See [Mixed picks are shown before they are built](guide.md#mixed-picks-are-shown-before-they-are-built).

## /vc:redesign

`/vc:redesign <page, route or component>` takes one page through a redesign, from what hurts today to a build that matches the agreed mockup. With no argument, Claude asks in chat which page.

![Step 2 of a redesign: today's account page as a mockup with three numbered regions, pains ticked per region, and the audience set to Admins, daily](images/skill-redesign.png)

The steps, each one screen:

1. **Read.** Claude reads the page's component and its siblings: their controls, colours, spacing and density. Every mockup after this is drawn in that look, so it compares fairly with the rest of the app. No screen.
2. **Pains.** Today's page as a mockup with numbered regions (above). Tick what hurts in each region, say who uses the page, and add anything else in the note field.
3. **Directions.** Two to four full-page sketches that answer the pains in different ways, one per row. Each has rating rows for the trade-offs that matter here, such as Effort, Clarity and Fit (see [Scores](guide.md#screens)), and the parts they share (header, form, actions…) can be mixed with **Use this …**. A short how-to sits above the recommendation.
4. **Mix.** If you took a part from another direction and sent it with **Show combined** on, Claude goes on with that combination. Otherwise it shows the combined page as a new version of the directions screen; send it as a plain pick before anything is built.
5. **Detail.** The choices the direction still leaves open, as small option groups: labels, empty-field text, icon or text, button order.
6. **States.** The empty, loading, error and first-visit states of the page, each with a field for notes.
7. **Contract.** The chosen direction with the details and states applied, as a new version of the directions screen. After your send, Claude submits its [build contract](guide.md#build-contract): one row per element. Wherever the design departs from the sibling pages' look, the row's `look` says so. Flag wrong rows; Claude fixes them and sends the contract again until every row is agreed.
8. **Build and compare.** Claude first asks where the build runs: here in vc, or in a separate Claude Code session that works from the run's record. When you pick a separate session, Claude saves the record with the files to touch and stops; the compare runs back in vc afterwards. Claude builds the page and compares it with the contract's mockup (see [Build contract](guide.md#build-contract)). When the state to compare needs a click, such as a panel that opens from a button, Claude mounts the real component on canned data in a throwaway page and deletes it after the compare. The redesign is done only when you **Approve** the compare.
9. **Record.** Press **Save to repo** on the contract chip to write the decision record into `docs/decisions/`. vc does not commit it. Claude also saves `redesign-<page>.md` in the session folder: your picks per step and the contract and compare state. It saves it again after each step you send, so a redesign you stop part way leaves one too.

![Three page layouts with Two columns picked and its header taken from Tabbed](images/mix.png)

If you gave Claude a reference image, it matches the image's character first (how much is light and how much dark, symmetry, density) before its details, and each new version differs visibly from the one before.

Run `/vc:redesign` on the same page again and Claude reads `decisions.md`, its own `redesign-<page>.md` (also from an earlier vc run of the same session) and the page's records in `docs/decisions/`, skips the steps already decided, and says which.

## /vc:explain

`/vc:explain <folder, file or symbol>` draws a code area as a map you can comment on and draw on, turns your marks into concrete moves, and writes a refactor plan. It reads and plans only: it edits no project file. Building the plan is a separate request.

![A map of src/server with lanes orders, payments, users and shared, a box per file with its exports, import counts and chips, and a purple arrow from orders/price.ts into the shared lane noted "Move price.ts here: payments imports it too"](images/skill-explain.png)

**How the map is built.** For a file or symbol, Claude maps the folder that holds it and marks its box. It finds the files and the imports between them:

- With a codegraph index (a `.codegraph/` folder at or above the working directory), from the index. Claude says so when the index is older than HEAD.
- Without one, from the relative `import … from "./…"` lines in the folder.
- When neither gives edges (another language, no index), it maps the files alone and says the edges are missing.

**The map screen** (`explain-<area>-map.html`):

- At the top, the two or three things Claude would change in this area, and why.
- One lane per folder one level under the area.
- One box per file: its path, its top exports, how many files it imports and is imported by, and a chip per import target (`→ hub`).
- At most 25 boxes. Past that, the most connected files stay and each lane's rest collapses into one `+N more` box. Lines between boxes are drawn only for 12 boxes or fewer; above that, the chips carry the edges.
- A field for what you want from the refactor.

**Telling Claude what to move.** Use the screen's own tools:

- **Comment** <kbd>C</kbd> on a box to ask or note something ("why does this import the session?").
- **Draw** <kbd>D</kbd>, then **↗ Arrow** <kbd>A</kbd>, from a box to a lane: move the file into that folder.
- An arrow from a box to another box: Claude reads it as a move beside that file, a merge or a dependency, and names its reading on the move card, so you can correct it.

A comment that asks to zoom into a box, or a box with more than 15 symbols, gets its own screen with the file's symbols as boxes; arrows and comments on both screens count.

**The moves screen** (`explain-<area>-moves.html`) has one card per arrow and per comment that asks for a change. Ask Claude to use its own recommendations instead, or as well, and each one gets a card too. Each card says:

- what changes ("Move `orders/price.ts` to `shared/`");
- the files whose imports change, found from the index or by searching import lines;
- the risk, including an import cycle the move would create. When it would, Claude picks another target and names the cycle on the card.

Pick **Do**, **Change** (write what instead in the card's note) or **Drop** per card.

**After.** The map with the **Do** moves applied and each **Change** as you described it, as a new version of the map screen. Send it as it is, or comment or draw on it again to rework that move.

**The plan.** The moves in order, the import rewrites for each, and the tests to run after each. Claude gives it in chat and writes it to `refactor-<area>.md` beside `decisions.md`. Moves you deferred are listed as open at the end.

## /vc:triage

`/vc:triage [<PR number or URL>]` goes through a GitHub pull request's open review threads and top-level comments with you, one card per item, and posts only the replies you approve on a final screen. With no argument it takes the current branch's PR, and asks when there is none.

It needs `gh`, signed in. When the PR is not on GitHub or `gh auth status` fails, Claude says so and stops. Nothing reaches the PR before you send the post screen.

![A triage page: a blocking thread on src/orders/cart.ts:42 with the code at the PR head and line 42 marked, Fix picked, and an editable draft reply; under it a PR comment with Reply picked](images/skill-triage.png)

1. **Fetch.** Claude reads the PR's head commit, each reviewer's latest vote, the unresolved threads (counting the resolved ones), and the top-level comments the PR author did not write and has not answered. For each thread it takes up to 20 lines of the file at the PR head around the commented line, or the thread's diff hunk when the thread is outdated.
2. **Triage.** Per item: a category (Bug, Question, Style, Nit, Design, Praise), whether the code at head still does what the comment is about, a recommendation, and a draft reply of at most 1200 characters. Praise, bot output and comments already answered get **Skip**.
3. **Overview.** The PR, its state, each reviewer's vote, the counts (open and resolved threads, comments to answer, blocking ones) and the pages to come. A warning line says when the post screen will recommend holding replies. Send to start; a message or comment here can change the order or leave cards out.
4. **Pages.** Up to 15 cards per page: blocking threads first, then threads by file and line, then comment cards. Each card has the thread's last comments (up to five), the code with the commented line marked, the recommendation, **Fix**, **Reply only** or **Skip** (a comment card has **Reply** or **Skip**), and the draft reply.
   - Pick per card. A card with no pick takes the recommended choice, and Claude says so.
   - Edit the reply in place. Your text is final and posted as you left it.
   - Comment on a code line, or anywhere on a card, to have Claude rewrite that reply. If you also edited the text, your text wins and Claude says so.
5. **Fixes.** When you pick **Fix** and the working directory is the PR's branch at its head, Claude offers in chat to make the fixes, and makes them on your yes. It commits nothing. Otherwise it lists the fixes. A **Fix** reply is held until its fix is at the PR head.
6. **Post screen.** Claude fetches the PR again first. A card whose thread got a new comment, was resolved, or whose line moved comes back on a new version of its page. Then each reply to post shows with its link and its exact text, with **Post** or **Hold**. Claude recommends **Hold** for all of them when the PR is closed or merged, or when your `gh` account is neither the PR's author nor a reviewer on it, since a post would be a stray public comment. Held **Fix** replies are listed under it, read-only, with the fix each waits for.
7. **Post.** Only the replies you picked **Post** on are sent, with the text the screen showed. Claude posts the first and reads it back, then the rest in order, and stops at the first failure. Only threads you picked **Fix** on are resolved, after their reply.
8. **Held fixes.** Tell Claude when the fixes are pushed. It checks which files changed at the new head, fills the commit into each reply whose file changed and shows them on a new post screen. A fix whose file did not change stays held.
9. **Record.** `triage-<pr>.md` beside `decisions.md` lists each card's pick, final text and posted link, or why it is held or open. Run `/vc:triage` on the same PR again and the posted items are skipped, held fixes wait for you to say they are pushed (step 8), and replies you held come back on the post screen with their text.

## /vc:suggest

`/vc:suggest <question, or a plan file>` answers an open decision ("how should I do X?", "which approach would you pick?") with two to four option cards instead of a wall of text. Claude also starts it on its own when a decision has real trade-offs. For the look of one page, use [`/vc:redesign`](#vcredesign); to map or move code, [`/vc:explain`](#vcexplain).

![Three approaches to keeping cart totals right, each with what it is, its precedent in the code, trade-offs and when it would win; A is recommended and picked, and all three are rated on Effort, Risk and Reversibility](images/skill-suggest.png)

1. **Frame.** Claude restates the question as one decision: "Choose how to X, given Y, optimising for Z". When you did not say what matters most, it says what it assumed instead of waiting. That sentence is the screen's title.
2. **Evidence.** Claude reads only what the decision touches: code that already solves a similar problem (cited as `path:line`), the project's rules on the topic (`CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`), and earlier decisions in `decisions.md` and `docs/decisions/`.
3. **Options.** Two to four approaches, including yours if you gave one. Any that breaks a hard constraint is dropped. They are ranked: a pattern already in the code first, then the project's documented convention, then the simplest, then the easiest to undo. When only one approach is viable, Claude says why in chat and shows no screen.
4. **Screen.** One card per approach: what it is, its precedent in the code (or "no precedent in the code"), its trade-offs, and when it would win instead. Rating rows for two to four criteria that separate the options. When the options are built from parts you could combine (storage, API, rollout…), each part has **Use this …**.
5. **Your answer.**
   - **Pick one.** Claude states your pick in chat. If your scores rank another option above it, it says so in one line.
   - **Scores but no pick.** Claude asks which option to go on with, the highest-scored first.
   - **A mix.** Sent with **Show combined** on, it counts as your pick. Otherwise Claude shows the combined option as a new version of the screen, and nothing is built until you send it as a plain pick.
   - **A comment or message** asking for a change or another option: a new version of the screen with it.
   - **Defer** or **Ask someone else**: the decision stays open, and nothing that depends on it is built.
6. **Go on.** Inside a task you asked for, Claude continues the task with your pick. A question on its own gets three to seven next steps (the files, and how to check the result), and Claude stops there: building it is a separate request.

Give it a plan file and Claude takes the plan's open questions as decisions, one screen each, in the plan's order. It does not review the plan itself. Questions already picked in `decisions.md` are skipped.

## /vc:debug

`/vc:debug <symptom, error or failing test>` finds a bug's cause with you before anything is fixed: an evidence board, hypotheses with how likely each is and what it costs to test, a probe plan you approve, results, then fix options. With no argument, Claude asks in chat what fails.

![The evidence board for a cart total that is too low: five numbered facts (symptom, how to reproduce, the error, the recent commits on cart.js, the loop) and a field with a fact the user knows](images/skill-debug.png)

1. **Evidence.** Before the first screen Claude runs read-only commands only: the failing test as it is, the recent commits on the files involved, the log. Each fact is a numbered box (`e1`, `e2`…): comment on one to say it is wrong or add context, and type facts you know in the field below.
2. **Hypotheses.** Two to six cards, each with its cause in one line, the facts for and against it by number, and the probe that would settle it. Two sliders show Claude's estimate of how likely it is and what a test costs: move them where it is off. Pick **Probe**, **Rule out** or **Not sure** per card. Claude recommends the likeliest cheap one first.

   ![Three hypothesis cards with likelihood and test-cost sliders; h1 is recommended and picked Probe, h2 is ruled out with a note](images/skill-debug-hypotheses.png)

3. **Probe plan.** One card per hypothesis you picked **Probe**: the exact command, or the temporary log line and the file it goes in, with **Run**, **Change** or **Skip**. Sending this screen approves exactly what it shows: commands run as shown (each still with its approval card), and a temporary line goes in with a `vc-debug` marker comment.
4. **Results.** A screen that stays open while the probes run, updated as each one ends: its output and what it shows, and each hypothesis confirmed, ruled out or open. When the probes are done, Claude removes every `vc-debug` line and shows `git diff` on the screen before it asks. **Fix it** goes on with the confirmed cause; **Another round**, or all ruled out, goes back to the hypotheses with the new facts.
5. **Fix options.** Two to four fixes as option cards, as in `/vc:suggest`, each with the regression test that would have caught the bug.
6. **Record.** `debug-<slug>.md`: the symptom, the cause and the facts for it, the hypotheses ruled out and why, the fix and its test, and what is open. Run `/vc:debug` on the same bug again and ruled-out hypotheses do not come back unless new evidence reopens them.
7. **Go on.** Inside a task you asked for, Claude fixes it with your pick, regression test first. Asked on its own, it gives the next steps and stops.

Claude never runs a probe that was not on the probe screen you sent, never leaves a `vc-debug` line behind, and edits no project file before you pick a fix.

## /vc:onboard

`/vc:onboard [<role or goal>]` gives someone new to the repo a tour in reading order, one stop at a time, and keeps track of what they understood. With no argument, the first screen asks for both.

![The route for a frontend person who will add tax to the cart page: lanes src/server, src/web and src/shared with numbered stops s1 to s4, the reading order as a list with price.js dragged above cart-view.js, and "How the tests run" typed as a stop to add](images/skill-onboard.png)

1. **Who.** Your role (Frontend, Backend, Full stack, Reviewer or Other) and the first task you will do. In a monorepo, also which package to tour.
2. **Read.** Claude reads the README, `CLAUDE.md` or `AGENTS.md`, the manifest's entry points and scripts, the top folders, and the import graph, the same way as [`/vc:explain`](#vcexplain). No screen.
3. **Route.** A map of the top folders with the stops in them, numbered, at most 12 and fewer in a small repo, picked for your role and task. Under it the reading order as a list: drag it to reorder. Comment on a stop to drop it or ask about it, and type stops you want added.
4. **Stops.** Up to six cards per page, in your order. Each has the files, what the stop does, the 10 to 20 lines that matter, the command that runs it or its tests, and the decision records in `docs/decisions/` that own its files. Mark each **Got it** or **Confused**, and say in the note what is unclear. Claude recommends neither: a card you leave unmarked counts as not seen yet.

   ![Stop cards: s2 The cart view, with its code, npm test and decision record 0001, marked Confused with the note "Where does the total come from?"; s5 How the tests run, below it](images/skill-onboard-stops.png)

5. **Again.** Each stop you marked **Confused** comes back on its own screen, explained another way: smaller pieces, a diagram, or one example traced through the code. Confused a second time, it goes into the record as open, and Claude says in chat which file and line to ask about.
6. **First task.** The files to open first, the test to run, and who or which decision record to ask. A switch, off by default, also writes the record to `ONBOARDING.md` in the repo.
7. **Record.** `onboard-<slug>.md`: your role and task, the route with each stop's mark, and the stops still open. The slug names the role and task (`frontend-cart-tax`), never a person. Run `/vc:onboard` again with the same role and task and the stops you got are left out: the confused and unseen ones come first.

Claude edits nothing in the project, except `ONBOARDING.md` when you turn the switch on; it does not commit it.

## /vc:testgap

`/vc:testgap [<folder>]` shows where tests are missing: the files that change most and are covered least, then one card per gap with a test sketch. With no argument it looks at the whole repo.

![The heat map of src/: lanes billing, auth and generated; invoice.js, session.js and the generated schema.js in strong orange, tax.js pale with the comment "This matters: wrong VAT is a legal problem", and format.js and token.js folded into "+1 with no risk" boxes](images/skill-testgap.png)

1. **Data.** Claude reads the coverage your repo's own command writes (vitest, jest or pytest with a JSON reporter), and runs it only when its output is missing or older than the last commit. When the repo defines no coverage command, Claude asks in chat before running one; without coverage, the map shows churn only and says so. Churn, commits and fixes come from `git log` over the last six months. No screen.
2. **Heat map.** One lane per folder and one box per file, coloured by risk: lines changed in six months times the share of lines without coverage. Each box has its lines covered, commits, lines changed and fixes; files with no risk fold into one box per lane. The recommendation lists the top five and why, and leaves out files whose header says they are generated. Comment on a box to skip it ("generated") or to say it matters, and it goes first.
3. **Gaps.** Up to 15 cards per page, riskiest first. Each has the untested functions and branches from the coverage JSON, a test sketch in your repo's test style, and the test file it goes in. Mark each **Write**, **Later** or **Skip**; **Write** is recommended for the top five.

   ![Gap card g2 for src/billing/invoice.js: risk 12.36, applyDiscount, creditNote and renderInvoice untested, a vitest sketch for tests/invoice.test.js, Write picked with the note "Discounts first; render can wait"](images/skill-testgap-gaps.png)

4. **Record.** `testgap-<folder>.md`: the coverage it read, each gap's verdict with its sketch and test file, the files you skipped and why, and the gaps left for later. Run `/vc:testgap` again on the same folder and the gaps you marked **Write** or **Skip** are left out.

Claude writes no test and edits nothing in the project; the coverage run writes only its own output. Ask for the tests afterwards and Claude writes them from the record.

## /vc:postmortem

`/vc:postmortem <incident id or short name>` writes up an incident with you: what happened when, what caused what, and what to change. It is blameless: screens and the record name systems, commits and steps, never people, and owners appear only on actions. With no argument, Claude asks in chat which incident.

![The timeline of "Checkout charged stale prices" in UTC: eight rows from git, deploy tags, the log and the alert, the alert's time corrected in place to 14:12, and a missing event typed below](images/skill-postmortem.png)

1. **Gather.** Claude asks in chat when it started and ended, what users saw, and for the logs, alert text or chat export to paste. Then it reads, without changing anything: the commits in the window, the deploy tags, the merged pull requests (through `gh`), and any revert.
2. **Timeline.** One row per event, by time, each with its source (`git`, `deploy`, `PR`, `log`, `alert`, `chat`). Press **Edit** to correct a time or a line in place; Claude takes your words as they are. Comment on a row that is wrong, and type missing events in the field below.
3. **Causes.** The events as boxes, and below them the factors: conditions such as a cache, a default or an alert that watches the wrong thing. Draw an arrow from a cause to what it caused, move each factor's weight where Claude's estimate is off, and mark it **Root**, **Contributing** or **Not a factor**.

   ![Events t1, t3, t4, t6 and t7 as boxes above the factor cards, with an arrow drawn from t1, the commit that brought the cache, to f1, "The price cache is keyed by SKU only", marked Root with weight 5](images/skill-postmortem-causes.png)

4. **Actions.** One card per action, each naming the factor it answers, with **Do**, **Change** or **Drop**, an owner (a team or role) and a due date. An action with no owner or date, and a root factor with no action, stay open.
5. **Record.** `postmortem-<id>.md`: a summary, the timeline, the causal chain from your arrows, the factors with their weights, and the actions with owners and dates. Writing it into the repo is a separate request.

What you paste stays in the session folder: Claude quotes only the lines that matter, with tokens and email addresses redacted, and writes no log into the project. It edits no project file and runs only read-only commands.

## /vc:upgrade

`/vc:upgrade [<package>]` goes through the repo's outdated dependencies with you, then runs the upgrades you approve, batch by batch. With a package name it covers only that package.

![Package cards: u2 express 4.19.2 → 5.1.0, a major bump, with the two breaking changes that touch this repo and the lines that use them (src/app.js:6 and :9), marked Upgrade; u3 typescript, a minor dev bump, below it](images/skill-upgrade.png)

1. **Data.** Claude reads `npm outdated --json` (or `pnpm outdated`, `pip list --outdated`, `cargo outdated`), and for each major bump the package's release notes through `gh api`, and the files and lines in the repo that use what they break. No screen; nothing is installed.
2. **Overview.** How many bumps are patch, minor and major, and the batches Claude recommends: every patch and minor bump together, each major alone.
3. **Packages.** One card per package: from → to, the breaking changes that touch this repo with the file and line, the files that import it, and the risk. Mark each **Upgrade** (alone), **Batch** (with the small bumps), **Pin** (keep this version; say why in the note) or **Skip**.
4. **Plan.** The exact install command for each batch, with exact versions, the checks that run after it (the repo's `typecheck` and `test` scripts) and the command that reverts it. Sending this screen approves exactly these commands; a change to one comes back as a new version of the plan first.

   ![The plan: b1 installs dotenv@16.4.5 and zod@3.23.8, b2 installs express@5.1.0, each followed by npm test and with its revert command](images/skill-upgrade-plan.png)

5. **Run.** A board that does not block: each batch's command and checks turn ✓ or ✗ as they run. At the first red check Claude stops, shows its output, and asks **Fix** (the fix comes on its own screen before any edit), **Revert batch** or **Stop**.
6. **Record.** `upgrade-plan.md`: each package's verdict, batch and result. Run `/vc:upgrade` again and pinned or skipped packages stay out until a new major is out.

Claude runs no install, update or script that was not on the plan you sent, reads release notes only through `gh`, and commits nothing.

## /vc:schema

`/vc:schema [<area or table>]` maps the data model as tables in lanes, then plans a change to it as cards with the draft migration SQL and its risk. With a table, it maps that table and the ones one relation away; with no argument, every table. It reads only: it runs no migration, connects to no database and edits nothing. When it finds no schema, it says where it looked and stops.

![The data model of tiny-shop-db: lanes accounts, shop and reporting; tables User, Session, Product, Order, OrderItem, daily_sales and product_sales with their columns and PK, UQ and FK keys, relations as lines; the comment "Can this overflow?" on daily_sales.revenue_cents and an arrow from Order.shippingStreet to the accounts lane](images/skill-schema.png)

1. **Read.** Claude finds the schema files (Prisma, Drizzle, TypeORM, EF Core, SQL migrations, Django or Rails models) and reads each table's columns, keys, indexes and relations. A repo with both, such as a Prisma schema and a folder of raw SQL migrations, gets both, with each table's source on its box. No screen.
2. **ER map.** One lane per schema or module and one box per table, with a row per column and its keys marked `PK`, `UQ` and `FK → T`. Relations are lines up to 12 tables, a chip on the column above that, as in [`/vc:explain`](#vcexplain). The recommendation names the changes Claude would make. Comment on a table or column to split it or ask about it; draw an arrow from a column to another table or lane to move it, or from one table to another to merge them.
3. **Changes.** One card per arrow and comment, or per recommendation if you ask for those. Each card has the change, the draft migration in your repo's dialect (additive steps first, the destructive step last and marked for a later migration), the code that reads the columns as `path:line`, and the risk on four rows: lock, backfill, data loss and rollback. Pick **Do**, **Change** (say how in the note) or **Drop**.

   ![Change cards: c1 moves the shipping address from Order into a new accounts.Address, with its draft migration in two parts and the backfill in between](images/skill-schema-changes.png)

4. **After.** The map again with the **Do** changes applied, as a new version of the map screen.
5. **Record.** `schema-<area>.md`: the schema sources read, and each change with its pick, note, draft SQL in order, the code that reads it and its risk. The draft SQL lives only there: writing it into the repo as a migration is a separate request. Run `/vc:schema` on the same area again and dropped changes stay out; changes the schema files now show are done.

## /vc:circuit

`/vc:circuit [new [<folder>] | <sheet, .kicad_pro or .net file>]` has two modes.

- **Create** (`new`): Claude designs a new board with you and writes it as a KiCad 10 project in a new folder: `<repo root>/<slug>/` by default, or the folder you name. It never edits an existing design, and it refuses a folder that already exists.
- **Review** (a sheet, a `.kicad_pro`, a `.net`, or no argument in a repo that has a KiCad project): Claude maps the schematic and gives one card per finding before you order the board.

With no argument and no KiCad project in the repo, Claude says so and offers create.

### Create

1. **Brief.** Form fields Claude fills from what you said: purpose, power input, main IC (or "pick for me"), connectors, interfaces, size or cost limits, and the board's slug. Claude also says whether `kicad-library` is installed. Without it, every part gets a box symbol and no footprint check.

   ![The brief of a sensor node: purpose, power input corrected to 150 mA, main IC, connectors, interfaces, limits and the slug as form fields](images/skill-circuit-brief.png)

2. **Blocks.** One box per block (power, MCU, sensor) with its job and the parts it will hold, and the signals between blocks as lines. Comment on a block to change it, or draw an arrow from one block to another to propose a signal.

   ![Three blocks, Power, MCU and Sensor, with +3V3 and I2C signals between them and an arrow from Sensor to Power with the note "Sensor enable from Power?"](images/skill-circuit-blocks.png)

3. **Parts.** One card per block, with two or three options. Each option names the part, the passives around it with their values and the datasheet section each value comes from (or **Judgement**), the footprint, the symbol and the datasheet.

   ![Part cards: p1 the 3.3 V regulator with an LDO and its 1 µF capacitors, p2 the MCU with its decoupling, enable pull-up and LED resistor](images/skill-circuit-parts.png)

4. **Map.** The agreed design, drawn like the review map: one lane per block, a box per part with a row per pin, net chips above. Its header names the folder, the files and the design's sha256. Sending this screen as it is approves writing exactly those files from exactly that design. A comment or an arrow gives a new version instead, and nothing is written.

   ![The connection map of the sensor node: the folder, six files and the design sha256 in the header, lanes power, mcu and sensor with their parts and pins](images/skill-circuit-map.png)

5. **Write and check.** A script writes the project through vc's approval card. Inside a block, wires join the parts. Between blocks, net labels join the nets, power nets get power symbols, and a `PWR_FLAG` goes on each supply nothing drives. Claude then runs `kicad-cli` on a copy in a temp folder for the netlist and ERC. The netlist must match the design exactly. Every ERC violation becomes a finding, reviewed as in review steps 3 and 4. An agreed change rewrites the board only while every written file is unchanged since.
6. **Record.** `circuit-<slug>.md`: the brief, the blocks, each part pick with its values and sources, the folder and each file's sha256, and the check and ERC results. Claude says which parts have box symbols you may want to replace. Open `<folder>/<slug>.kicad_pro` in KiCad to lay out the board.

### Review

Review edits no design file and orders nothing. With a sheet name, Claude maps that sheet and shows the nets that leave it as chips. With a `.kicad_pro`, it picks that project when the repo has several. With a `.net` file exported from KiCad by hand, it reads that file. With no argument, it maps the whole board and says so. It runs `kicad-cli` only on a copy of the design in a temp folder, so no file appears in your repo. When there is no `kicad-cli` and no `.net` file, it says so and stops.

![The map of a 3.3 V sensor board: lanes power and mcu, parts as boxes with a row per pin, net chips above them, U1's EN row marked "not connected" and a comment on it](images/skill-circuit.png)

1. **Read.** Claude finds the KiCad files, copies the project into a temp folder, and runs `kicad-cli` there for the netlist and the ERC report (and the board check, when there is a `.kicad_pcb`). A small script turns the netlist into JSON. Claude then checks that `git status` shows nothing new. ERC warnings about missing libraries on your machine get one line in chat, not a finding. No screen.
2. **Map.** A recommendation names the two or three findings Claude would fix before ordering. One lane per sheet, or per block Claude names when there is one sheet. One box per part with its ref, value and footprint, and a row per pin with its number, name, type and net. A pin with no net says **not connected**. Net chips sit above the lanes; signal nets are lines up to 12 parts. Comment on a part, pin or net to question it; draw an arrow from one pin to another, or from a pin to a net chip, to propose a connection.
3. **Findings.** One card per finding, from the ERC report, a checklist (floating inputs, decoupling, pull-ups, single-node nets, regulator load, board parity), your comments and your arrows.

   ![Finding cards: f1 U1's EN pin is floating, f2 two IC power pins sharing one decoupling capacitor, f3 no pull-ups on SDA and SCL](images/skill-circuit-findings.png)

   Each card has the finding in one line, the pins and nets it rests on, its evidence (**ERC**, **Netlist**, **Datasheet** or **Judgement**), the change in words, and the risk on four rows: spin, bodge, BOM and confidence. Pick **Do**, **Change** (say how in the note) or **Drop**.
4. **After.** The map again with the **Do** changes applied, as a new version of the map screen: new parts as dashed boxes, new connections on their pin rows.
5. **Record.** `circuit-<slug>.md`: the design files read, the `kicad-cli` version, the ERC counts by type, and each finding with its pick, note, evidence and change. Claude lists the **Do** changes as a checklist to work through in KiCad. Making them is your work. Run `/vc:circuit` on the same board again and dropped findings stay out; findings the netlist now shows fixed are done.

## /vc:perf

`/vc:perf <command, test or local URL>` profiles what is slow, draws the profile as a flame graph, and tries the fixes you pick, measuring each. It runs no profile and changes no file that was not on a screen you sent, and it commits nothing.

![The flame graph of npm run report: all, then Node's module loader, then report.js's sortRows, its comparator and slowKey in orange as the three frames to start with, Node's own frames in grey, and the comment "Expected: it is the rows we build" on the garbage collector's box](images/skill-perf.png)

1. **Plan.** The exact profile command, with where the profiles go (a folder outside the repo), and a **Runs** slider for how often it runs. Node gets `--cpu-prof`; Python `py-spy`; native code `perf`; a local URL the repo's server under `--cpu-prof` with `curl` to `localhost` only. **Run** approves exactly that; **Change** shows the plan again.
2. **Profile.** The command runs as shown, as many times as the slider says.
3. **Flame.** The skill's helper, `flame.mjs`, draws the profile: one box per function, as wide as its share of the time, the functions it calls below it. Frames under 0.5 % merge into their caller, at most 400 boxes. The recommendation names the three frames of your own code with the most time in the function itself. Comment on a box to ask about it or to say it is expected.
4. **Ideas.** One card per idea, with the frames it is about, the exact diff and what it can save, two sliders for gain and cost set to Claude's guess, and **Try**, **Later** or **Drop**. The check that runs after each try (your test script) is on the screen too. Send applies only the diffs you mark **Try**.

   ![Idea cards: i1 "Build each sort key once" with its diff, gain 5 and cost 1, Try picked; i2 below it](images/skill-perf-ideas.png)

5. **Try.** A board that updates while it works: per try the diff, the same profile command, the check, and before, after and gain. A red check reverts that diff at once. At the end you **Keep** or **Revert** each, and a second flame graph shows the kept state.
6. **Record.** `perf-<slug>.md`: the command, the baseline, each idea with its sliders and pick, each try with its gain and whether you kept it. The kept changes are in your tree, uncommitted.

## /vc:api

`/vc:api <route, resource or OpenAPI file>` changes an HTTP API with you: its endpoints and shapes first, then designs to pick or mix per endpoint, a contract you agree row by row, and the build checked against it with real requests. With no argument, Claude asks in chat which API and what should change. Nothing in the project changes before the contract is agreed.

![Three designs for the orders API, one block per endpoint; A, cursor pages, is picked, and its POST /orders is taken from B, which keeps the error string the mobile app shows](images/skill-api.png)

1. **Read.** The OpenAPI file when there is one, otherwise the route handlers; the files that call each endpoint; and how the repo starts the API. No screen.
2. **Endpoints.** One box per endpoint with its parameters, request body, each status code with its response shape, and who calls it. Comment on an endpoint to say what must not change or who depends on it, draw an arrow to move a field, and correct the change in the field below.
3. **Designs.** Two to four designs, each with one block per endpoint it touches, breaking changes marked with the callers they break. Rate them, and take one endpoint from another design with **Use this …**; with **Show combined** on, Claude goes on with that combination, otherwise it shows it first (see [Mixed picks](guide.md#mixed-picks-are-shown-before-they-are-built)).
4. **Contract.** The agreed design with its check plan: the command that starts the API, and each request it will send afterwards, as an exact `curl` to `127.0.0.1`, with the status and fields it expects; requests that write are marked. Your send approves exactly these. Then the [build contract](guide.md#build-contract), one row per endpoint: the path as the region, method and path as the label, the request and response shape as the content, the status codes as the look, and the old shape it replaces. Flag wrong rows until every row is agreed.
5. **Build, then check.** Claude builds the handlers, the OpenAPI file and the tests, starts the API on a free local port and sends the plan's requests, filling in a board as they come back: per row ✓ when the status and fields match, ✗ with what differs. Each ✗ row gets a card: **Fix** changes the build and checks again on a new version of the board; **Accept** keeps it, with your note. Requests go only to `localhost`, `127.0.0.1` or `[::1]`. There is no pixel compare for an API, so the contract chip stays at **Built** and **Save to repo** is not offered.

   ![The check board: six requests in three contract rows; GET /orders?limit=51 expected 400 and got 200, so row 1 is ✗ with a card picked Fix and the note "51 must be a 400"](images/skill-api-check.png)

6. **Record.** `api-<slug>.md`: the endpoints before, the design and any mix, the agreed rows, each check with its result, the ✗ rows you accepted, and the callers a breaking change touches. Run `/vc:api` on the same resource again and a board with open ✗ rows picks up there.

## Files the skills write

All of these sit in the session's artifact folder (see [Screens](guide.md#screens)), except the decision record, which goes into the project.

| File | Written by | What it holds |
| --- | --- | --- |
| `content/<slug>-*.html` | every skill | The screens, one file per screen and version |
| `decisions.md`, `results.jsonl` | vc, on every send | Your picks, scores, mixes and messages |
| `contract-<mockup>.json` | `/vc:redesign` | The build contract and its state |
| `docs/decisions/NNNN-<mockup>.md` | **Save to repo**, after `/vc:redesign` | The decision record, in the project; never committed by vc |
| `redesign-<page>.md` | `/vc:redesign` | The pains, direction and detail picks, the contract and compare state |
| `explain-<area>.md` | `/vc:explain` | The refactor plan |
| `triage-<pr>.md` | `/vc:triage` | Per card: the pick, the final text, the posted link or why it is held |
| `debug-<slug>.md` | `/vc:debug` | The cause and its evidence, ruled-out hypotheses, the fix and its test |
| `onboard-<slug>.md` | `/vc:onboard` | The role and task, the route with each stop's mark, the stops still open |
| `ONBOARDING.md` | `/vc:onboard`, only when you turn it on | The same, in the project; never committed by vc |
| `testgap-<folder>.md` | `/vc:testgap` | The coverage read, each gap's verdict with its test sketch, skipped files, gaps for later |
| `postmortem-<id>.md` | `/vc:postmortem` | The summary, timeline, causes with weights, and actions with owners; blameless |
| `upgrade-plan.md` | `/vc:upgrade` | Per package: the verdict, the batch and its result; why a package is pinned |
| `schema-<area>.md` | `/vc:schema` | The schema sources, and each change's pick, note, draft migration SQL and risk |
| `circuit-<board>.md` | `/vc:circuit` | Create: the brief, blocks, part picks, the folder with each file's sha256, and the check results. Review: the design files and kicad-cli version read, the ERC counts, and each finding's pick, note, evidence and change in words |
| `perf-<slug>.md` | `/vc:perf` | The profile command, the baseline, each idea's pick and sliders, each try's gain and whether it was kept |
| `api-<slug>.md` | `/vc:api` | The design and mix, the agreed contract rows, each check with its result, accepted ✗ rows |

The `.md` records are written by vc's `save_skill_record` tool, one per skill and slug (a later run replaces it), and each save adds a `skill-record` line to `results.jsonl`. To write a skill of your own on the same parts, see [Writing a vc skill](writing-skills.md).
