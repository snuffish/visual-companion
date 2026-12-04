# Skills

vc loads its own plugin, `vc`, into every session it starts, so these commands exist only in vc. Type `/vc:` in the composer to see them. If the plugin does not load, vc prints a warning in the terminal it was started from, and the `/vc:` commands are missing.

| Command | Use it for | Ends with | Edits project files |
| --- | --- | --- | --- |
| [`/vc:redesign <page>`](#vcredesign) | Reworking one page, route or component | An approved build and a decision record | Yes, in the build step |
| [`/vc:explain <area>`](#vcexplain) | Seeing how a folder hangs together and planning moves | A refactor plan | No |
| [`/vc:triage [<PR>]`](#vctriage) | Answering a GitHub pull request's review threads | Posted replies, resolved fixed threads | Only the fixes you agree to |
| [`/vc:suggest <question>`](#vcsuggest) | An open "how should I do X?" | Your pick, then the task goes on | Not before you pick |

The images on this page come from `npm run docs:screenshots`, which runs the real app on canned data.

## How the skills work

All four follow the same pattern as any other screen in vc (see [Screens](guide.md#screens)):

- **One screen per step.** Each step is a screen in the pane, and Claude waits for your **Send** before the next one. It never puts two steps on one screen.
- **A recommendation on top.** Every screen that asks you to choose opens with Claude's pick and its cost, and tags that option **Recommended**. Picking another one is fine; `decisions.md` records whether you followed it.
- **Defer and Ask someone else.** The menu next to **Send** leaves a question open. Claude lists it in chat as open, builds nothing that depends on it, and goes on with the rest.
- **Your message counts.** The note beside **Send**, comments and drawings count as much as a chat message.
- **Named screens.** Each skill starts its screen file names with what they are about (`settings-pains.html`, `explain-server-map.html`, `triage-42-p1.html`, `suggest-cart-totals.html`), so `decisions.md` shows which page, area, PR or decision each pick was for.
- **Run it again to resume.** `/vc:redesign` and `/vc:suggest` read `decisions.md` first and skip what is already decided; `/vc:triage` reads its own `triage-<pr>.md`. Claude says what it skipped.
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
8. **Build and compare.** Claude builds the page and compares it with the contract's mockup (see [Build contract](guide.md#build-contract)). When the state to compare needs a click, such as a panel that opens from a button, Claude mounts the real component on canned data in a throwaway page and deletes it after the compare. The redesign is done only when you **Approve** the compare.
9. **Record.** Press **Save to repo** on the contract chip to write the decision record into `docs/decisions/`. vc does not commit it.

![Three page layouts with Two columns picked and its header taken from Tabbed](images/mix.png)

If you gave Claude a reference image, it matches the image's character first (how much is light and how much dark, symmetry, density) before its details, and each new version differs visibly from the one before.

Run `/vc:redesign` on the same page again and Claude reads `decisions.md` and the page's records in `docs/decisions/`, skips the steps already decided, and says which.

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

## Files the skills write

All of these sit in the session's artifact folder (see [Screens](guide.md#screens)), except the decision record, which goes into the project.

| File | Written by | What it holds |
| --- | --- | --- |
| `content/<slug>-*.html` | every skill | The screens, one file per screen and version |
| `decisions.md`, `results.jsonl` | vc, on every send | Your picks, scores, mixes and messages |
| `contract-<mockup>.json` | `/vc:redesign` | The build contract and its state |
| `docs/decisions/NNNN-<mockup>.md` | **Save to repo**, after `/vc:redesign` | The decision record, in the project; never committed by vc |
| `refactor-<area>.md` | `/vc:explain` | The refactor plan |
| `triage-<pr>.md` | `/vc:triage` | Per card: the pick, the final text, the posted link or why it is held |
