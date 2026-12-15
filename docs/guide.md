# User guide

Visual Companion runs a Claude Code session in your browser. The chat sits in a rail on the left. Everything Claude wants you to look at or decide on appears in the pane on the right, and your answer goes back to Claude as the tool's result.

The images on this page come from `npm run docs:screenshots`, which runs the real app on canned data.

## Starting

```bash
vc                                   # new session in the current folder
vc --brief "Show me 3 header styles" # start with a first message (text, or a path to a file)
vc --fork "$CLAUDE_CODE_SESSION_ID"  # continue the session you are in as a copy; Back returns to it
vc --continue                        # resume the last vc session of this folder, in place (--force after Back to CLI)
vc --permission-mode acceptEdits     # default | acceptEdits | plan | auto
vc --no-open --port 4321             # print the URL instead of opening a browser
vc doctor                            # check Node, the build, the token, Claude Code, Chrome, folders and ports
vc show layout.html                  # from a terminal: one screen to the running vc; prints the answer as JSON
vc decisions                         # print the decision log of this repo's last vc session (--all: every session)
vc decisions --records               # list the decision records in docs/decisions
vc why src/settings/Page.tsx:42      # the decision records behind a file or a line
vc check --base origin/main          # check decision records against the code (CI); --url re-compares live
```

If vc won't start, or Compare and Diff fail, run `vc doctor` first. ✗ marks something vc can't run without, and ! marks something that only limits a feature, such as Chrome for Compare. Each problem comes with the fix.

`vc show <file.html>` lets a Claude session in a terminal ask one question with vc's screens, without moving the whole session over with `vc --fork`. Start `vc` in the same repository first. The screen opens in the session that vc is running, beside any screens already waiting there, tagged **Terminal** in the [inbox](#several-questions-at-once), and the chat notes that a terminal sent it. The command waits until you press **Send**, then prints the same `{status, file, result}` JSON that `show_screen` returns. Drawn boxes and pasted images come back as file paths (each drawing's `image`, and `pastedImages`). Images the HTML links to with a relative path (`<img src>` or CSS `url()`) are sent along when they are PNG, JPEG, GIF or WebP files in the screen's folder. vc's own Claude is not told about the screen or the answer. The answer goes into that session's `results.jsonl` and `decisions.md`, marked as coming from a terminal.

The command exits 0 when the user sent an answer. It exits 3, still printing the JSON, when the screen was superseded (another `vc show` sent a screen first: every terminal counts as one asker, with one screen open at a time), cancelled, or timed out (`--timeout <seconds>`). It exits 1 on an error, for example when no vc is running, or when 8 screens already wait there. A screen vc's own Claude shows waits beside it rather than replacing it, and Claude's **Stop** leaves it open. Ctrl-C takes the screen back out of the pane. If several vc apps run for the repository, pick one with `--port <n>`. Claude Code's Bash tool stops a command after 2 minutes by default, so a Claude that runs `vc show` should run it in the background or pass a longer Bash timeout. vc finds itself through `.visual-companion/running/<pid>.json` in the artifact folder, which holds the port and the key for `vc show` (mode 0600, removed when vc stops).

`vc decisions` prints the decision log of the repository's last vc session as markdown, together with the picks of every session that session continues. `vc decisions --all` prints every vc session of the repository, oldest first, each with only its own picks. Both read the files described under [Screens](#screens) and change nothing, so you can pipe the output.

`vc` prints its URL (`http://127.0.0.1:<port>/`, no key) and opens it. A new session first asks whether to load the folder's project settings and hooks (**Trust**), or to run with your user settings only.

## Screens

Claude shows a screen with the `show_screen` tool: an HTML fragment with options, form fields, ranked lists and sliders. The tool usually blocks until you press **Send to Claude**; see [Screens that do not wait](#screens-that-do-not-wait) for the other kind.

![A screen with three header options, a recommendation, a slider and a note field](images/screen.png)

- **Options:** click one (or several, when the list allows it). Claude puts its recommendation at the top and tags that option.
- **Sliders:** the value shows as you drag, and the mockup follows it live through CSS variables.
- **Fields:** text inputs, selects, toggles and text areas come back by name.
- **Mix and match:** when Claude marks the parts of each option (header, sidebar, footer…), hovering a part shows **Use this header**. Click it to keep your pick but take that part from another option, for example B with C's header. The part gets a dashed outline, the footer says "header from Tabbed", and Claude gets `mix: {header: "c"}`. Click again to undo. A part taken from the option you picked anyway is dropped.
- **Show combined:** once you have picked one option and taken a part from another, the picked option gets a **Show combined** button. It swaps the parts you took into your pick, in place, each outlined and tagged with the option it came from. Send while it is on and Claude knows you have seen the combination (`mixSeen`), so it can build it without showing you a combined version first. **Show as written** puts the option back. Picking another option turns it off.
- **Edit** <kbd>E</kbd>: when Claude marks text as editable (headings, button labels, help text), the pane offers **Edit**. Click into the text and change it; <kbd>Enter</kbd> ends a one-line edit, and one <kbd>Esc</kbd> leaves Edit mode, also from inside the text you are changing. Changed text is highlighted, the footer counts the edits, and Claude gets each one as exact before → after, to use word for word. Only text Claude marked can change, and clicks in Edit mode pick nothing.
- **Comment** <kbd>C</kbd>: turn on comment mode and click any element to attach a note to it. Claude is told which option and part the note sits in.
- **Scores:** when Claude adds criteria to a set of options, each option gets a row of rating buttons per criterion (1–5 by default), with a total. Rating never picks the option, so you can score all of them and still pick one, or none. Click a score again to clear it. Claude gets every score, and `decisions.md` shows them as a table, best total first.
- **Accept recommended** <kbd>Shift</kbd>+<kbd>R</kbd>: on a screen where Claude marked a recommendation and asks for nothing you must set yourself (no required field, ranked list or slider), this button picks the recommendation and sends it in one click. Your comments, drawings and message go with it. `decisions.md` notes that you accepted the recommendation as it was.
- **How sure Claude is:** Claude marks its recommendation high, medium or low confidence. It should only ask you at medium and low; at high it goes ahead and lists the choice in chat as a default you can override. `decisions.md` shows the level next to the recommendation.
- **Decide, Defer or Ask someone else:** the menu next to **Send** says whether this is your decision. **Defer** tells Claude to leave the question open for now; say why and until when in the message. **Ask someone else** tells Claude that another person decides; name them in the message. Both are noted in `decisions.md`.
- **Draw** <kbd>D</kbd>: turn on draw mode and drag a box over any area, then say what's wrong with it. This is for feedback about a whole region rather than a single element ("this corner feels empty"). Claude gets the note, the elements the box covers, and a cropped image of the area with the box outlined. The crop is taken from the screen as Claude wrote it, so your picks and slider positions don't show in it. Crops are saved in `drawings/` next to `results.jsonl`, and need Chrome, like Compare. Without Chrome, Claude still gets the note and the elements. Up to 10 drawings per screen; × removes one, and <kbd>Esc</kbd> leaves draw mode.
- **Pen and Arrow (in draw mode):** the row under the pane header shows three tools, ▭ Box <kbd>B</kbd>, 〰 Pen <kbd>W</kbd> and ↗ Arrow <kbd>A</kbd>. <kbd>D</kbd> keeps the tool you used last. Pen draws freehand, so you can circle or underline something. Arrow drags from one thing to another, and Claude reads it as "from X to Y" with the element under each end. Strokes and arrows join one *mark* with one note until you type in the note, press <kbd>Enter</kbd>, switch to Box or leave draw mode. <kbd>Z</kbd> takes back the last stroke or arrow of that mark. Claude gets the note, the elements, each arrow's from and to, and a crop with the strokes painted on.
- **Width and Dark:** the row under the pane header shows the screen to fit the pane, or 360, 768 or 1280 px wide (a phone, a tablet, a desktop), and **☾ Dark** switches it to its dark theme, if Claude drew one. Both stay as you set them from screen to screen. Claude is told the width and theme you were looking at when you sent, so a comment or drawing about the phone layout reads as one.
- **Rows, Columns, Scaled:** the same row lays out a screen's options one per row (**Rows**, as Claude wrote it) or side by side, to compare them on one view. **Columns** reflows each option to its column, so a wide mockup can wrap or stack. **Scaled** keeps each mockup's row-view layout and shrinks it to fit its column. It only changes what you see: Claude gets the same picks either way. vc remembers the layout you pick for the next screens; a screen of several wide mockups may open in Scaled or Columns because Claude asked for it (`data-layout`), and you can still switch.

![Three panel directions side by side in the Scaled layout: each option's mockup keeps its full-width layout, shrunk to its column, with titles and rating rows at full size](images/options-scaled.png)
- **Tokens:** when Claude writes a screen's colours, sizes and fonts as design tokens, **◆ Tokens** opens a panel with one control per token: a colour picker, a number with its unit, a list of fonts. The screen restyles as you change them, **↺** puts one back and **Reset all** all of them. Claude gets the values you changed and builds with them; they carry over to the next version of the screen.
- The footer sums up what you picked. Your typed note counts as much as a chat message.

![Three header options scored on Effort, Clarity and Fit with totals; the answer is set to Ask someone else, with a message naming who](images/score.png)

![Draw mode with the Box, Pen and Arrow tools: a purple box over option C's tabbed header with the note "Tabs feel cramped next to the title", and a pen loop around option A's header with an arrow to option B, noted "Use this header's spacing on B"; the footer counts 2 drawings](images/draw.png)

![Three page layouts: B is picked and its header is taken from C, outlined and marked header from here; the footer reads Picked: Two columns · header from Tabbed](images/mix.png)

![The same layouts with Show combined on: option B now shows C's tabbed header in place, outlined and tagged from Tabbed, with Show as written and Combined: header from Tabbed under it; the footer adds shown combined](images/mix-combined.png)

![Edit mode: the header titles and the Save label are outlined as editable; B's title reads Account & security and its button Save changes, both highlighted; the footer counts 2 edits](images/edit.png)

![The Tokens panel over a 768 px wide screen: accent, surface, radius, pad and font tokens, three of them changed; the view row shows Rows, Columns, Scaled, Fit, 360, 768, 1280, Dark and Tokens · 3](images/tokens.png)

Ranked lists get drag handles and numbers. A mockup can follow the order live:

![A ranked list of dashboard widgets next to a mockup that follows the order](images/rank.png)

Each screen is saved under `~/.cache/agent-artifacts/<repo>/.visual-companion/<app-session>/content/`, never overwritten. Every send is written to `result.json` next to it (the latest; `results.jsonl` keeps all), and the click path to `events` (past 5 MB it moves to `events.1` and a new file starts).

`decisions.md` in the same folder is the session's decision log, rewritten after every send: per screen, the options you picked (by title), any parts mixed in from other options, the one Claude recommended and whether you followed or overrode it, the commit the code was at, and your message. Each `results.jsonl` line carries the same: `labels` (value → title), `recommended`, `followedRecommendation` and `head`. Each line also names the Claude Code `session` it was made in. When you go on with a session in a later vc run (**Resume session**, `vc --continue`, or a fork from **History**), `decisions.md` starts with that session's earlier picks, and those of every session it continued in turn. A screen a terminal sent with `vc show` gets a **From:** line, and its `results.jsonl` line has `"via": "vc show"`. Such a screen is never brought back after vc stops. When a `/vc:` skill saved a record, `decisions.md` ends with a **Records** list naming each one (skill, slug, file, when).

If vc stops while a screen is waiting (it crashed, you pressed Ctrl-C, or you switched sessions), open that session again from **History**, with `vc --fork <session-id>` or `vc --continue`, or press **Resume session** when Claude Code stopped. Its screens come back in the pane, and the one that was waiting waits again. Claude's original call ended with the old run, so **Send** delivers your answer to Claude as a chat message. A screen you left on purpose, with **Stop** or **Back to CLI**, is not reopened. Screens are not brought back for **New session** or a rewind. A restored screen's `files/` images are read from the folder that screen was saved in, so they show as before.

A new version of a screen (`layout-v2.html` after `layout.html`, or one Claude says replaces it) starts from what you sent on the earlier one. Your picks, field values, rank order and sliders come back where the new screen still has them. Comments come back on the elements they pointed at, tagged with the earlier file name, and the caption over the screen shows **↳ from layout.html**. Remove a carried comment with × once it is dealt with; the ones you keep reach Claude marked as carried.

![Version 2 of a header screen: the earlier pick, slider value and comment carried over, tagged from headers.html](images/carry.png)

**Finding a screen.** Screens group into topics: a screen and its later versions (`layout.html`, `layout-v2.html`, …) are one topic. The frame number over the screen (`01 / 05 ▾`) counts topics and names the version you see; **‹ ›** (<kbd>Alt</kbd>+<kbd>←</kbd> / <kbd>→</kbd>) step from topic to topic and land on a topic's waiting version, else its latest.

- **Strip:** click the frame number to open a strip of topic frames under the header: the topic number, its version count, ✎ and the number of comments, and its state (● waiting, ✓ and your pick once sent). A topic with more versions shows as a stack; click it to fan its versions out and open one.
- **Sheet** <kbd>S</kbd>: grows the strip into every topic, one row each with all its versions. Picking a frame opens it and shrinks the sheet back to the strip; <kbd>S</kbd> or <kbd>Esc</kbd> also shrinks it.
- **⌕ Go to** <kbd>G</kbd> <kbd>S</kbd>: finds a screen by name or topic number. The **Waiting**, **Sent** and **Commented** chips narrow the list; arrow keys and <kbd>Enter</kbd> open one, <kbd>Esc</kbd> closes it. On a phone it opens as a panel over the pane.

Keys work while the pane has focus. <kbd>G</kbd> <kbd>S</kbd> does not fire while the screen itself has focus; <kbd>S</kbd> does.

![The screen strip open under the pane header: five topic frames, header-styles as a stack of three versions with its waiting dot](images/screen-strip.png)

![The header-styles stack fanned out: v1 and v2 sent with their picks, v3 waiting](images/screen-fan.png)

![The sheet: five topics, one row each, with every version and its pick](images/screen-sheet.png)

![The Go to finder with "nav" typed: both nav-layout versions with their picks](images/screen-finder.png)

![On a phone: the strip scrolls sideways under the screen header](images/phone-strip.png) ![On a phone: Go to as a panel over the pane, with nav typed](images/phone-finder.png)

**⇆ Compare** in the screen header puts the screen next to an earlier one: side by side, as an onion skin (a slider sets how much of the newer screen shows through) or with a swipe line. It starts with the screen's earlier version: the one Claude said it replaces, else the closest earlier `-vN` of the same name (`layout-v3.html` → `layout-v2.html` → `layout.html`), else the screen shown just before. Both pickers can change the pair. **Diff** screenshots both screens in headless Chrome at the pane's width and shows the overall match, the match per third of the screen and the differences in red. It uses the same browser as `compare_screen`, so it needs Chrome or Chromium (or `VC_CHROME`). The waiting screen stays loaded behind it, so its picks are kept.

![The compare view in swipe mode: the first header screen on the left of the line, version 2 on the right](images/compare.png)

**Comment** (C) and **Draw** (D) work on the newer screen of the pair, as on a screen in the pane. **Send to Claude** in the compare footer sends them, with the note beside it, as one chat message that names both screens; drawn boxes go along as cropped images. It answers no screen: the waiting screen still waits, and Claude can show a new version of the newer one. After Send the newer screen loads again, clean.

![The compare view: version 2 on the right with a comment pinned to option B2's title, Keep Save on the right, as in round 1; the footer reads 1 comment on headers-v2.html with the note Closer to the first round and Send to Claude](images/compare-notes.png)

Reloading the tab keeps what you did on a waiting screen: picks, form fields, rank order, sliders, comments and the message beside **Send**. They are kept in the tab until the screen is sent or closed. A restored comment's pin sits in the middle of its element. Anything the screen no longer has (a removed option, a comment on a deleted element) is dropped.

## Live pane

**● Live** in the screen header (or **Open your app live** in an empty pane, or L) shows your running app in the pane: type a local URL such as `http://localhost:5173/` and **Open**, or let Claude open one with `open_live`. Only addresses on this machine work (`localhost`, `127.0.0.1`, `[::1]`); the first time Claude opens a new address you get an approval card. vc serves the app through a port of its own, so an app that refuses to be framed still shows, and its dev server's reload on save still reaches it. When the app calls another local server, such as its API on another port, vc routes those calls through its port too, so the server's CORS rules and the app's sign-in cookies work as they do when you open the app directly; the first call to each such address asks you on an approval card, and a no holds until you open the app again. Use it as usual; the width presets and **Dark** (which sets `color-scheme`, the `dark` class and `data-theme="dark"`) work as for screens.

To tell Claude about it, use the tools above the app: **Comment** (C) on any element, **Draw** (D) a box, pen strokes or arrows, or **Pick** (P) elements (click one, Shift-click to add more). While commenting or picking, the app gets no clicks. Each note joins the list under the app, also across pages and reloads, until you press **Send to Claude** (with an optional message). Claude gets one chat message, even while it is working: per note the page, the element's selector, text, a few styles, an HTML excerpt and, when the page carries one, a hint at its source file (`data-inspector-*` attributes, `data-source`, or React's development build); drawn areas come as cropped images of a fresh load of the page. **✕ Close app** stops vc from serving it.

Each element you **Pick** also gets a card under it with the decision records that put it there: from its source hint (the records that own that file, or that line), or, without one, the records whose build contract has a row whose selector the element sits in. The card says what was picked and whether it followed the recommendation; click the record to open it in History's Decisions tab with its mockup. No record found, or a source outside the repository, says so; it never holds up the pick.

![The Live pane: the account page of a local app with a comment pinned to its subtitle and the Save changes button picked; the list under it holds both notes, the second with SaveButton.tsx as its source hint, and the footer a message and Send to Claude](images/live.png)

## Build contract

When you agree on a mockup that will become code, Claude sends its element inventory with `submit_contract`: a screen with one row per element (region, exact label, look, content, lines, what it replaces). Leave a row switched on if it is right; switch it off and write what to change if not, then **Send**. Claude fixes the rows you flagged and sends the contract again until every row is agreed.

When the build is done, Claude calls `compare_screen` with the page's local URL. The first time it screenshots a new address (such as `http://localhost:5173`) you get an approval card. vc then shows a compare screen: mockup and page side by side, an onion-skin slider and a swipe slider over the two, the differences in red, a match score overall and per ninth of the page, and the contract rows it could check on the page (✓ or ✗). When the mockup's pick was sent in a git checkout, the compare screen ends with a **Code** section: the files changed since that commit (committed or not, new files too), each linked to its diff. Pick **Approve** only when the build matches, or **Needs work** with a note. Approve moves the contract to Approved and records the commit in `decisions.md`. Compare needs Chrome or Chromium; see the README.

The chip in the top bar follows the contract: **Agreed → Built → Compared → Approved**. It moves to Built when Claude edits files after the agreement. If Claude ends a turn while the contract is agreed or built but not compared, vc sends it back once with a reminder to compare (only while a tab is open). The contract is saved as `contract-<mockup>.json` next to `results.jsonl`. Contracts outlast the vc run: after Resume, `vc --continue` or a fork, the chip shows the latest contract of that session again, and the reminder to compare still applies.

Once a build is approved, the chip offers **Save to repo**. It writes a decision record into the project (see [Decision records](#decision-records)): `docs/decisions/0007-layout.md` for people, `0007-layout.json` beside it for tools, and the mockup copied to `0007-layout/mockup.html`. Records are numbered after the highest one in `docs/decisions/` (at the top of the git repository) and never overwrite one. Nothing is written until you click it, and the first save in a repository shows an approval card naming the folder; vc remembers your answer in `.visual-companion/decision-records.json`. vc never commits the record: commit it with the build. After saving, the chip shows **Saved** and its tooltip names the file. The chip with **Save to repo** is in the top bar of the version 2 image above.

## Decision records

A decision record keeps an approved build's decision true after the session: what you picked and why, the mockup it was built against, and the files it produced. vc reads records back when Claude works on those files, when you ask why code is the way it is, and in CI.

![History, Decisions tab: the records of the repository, the active one open with its mockup copy and Markdown; the chip says Save to repo supersedes 0003](images/decisions.png)

**What Save to repo writes.** Three things with one number and one name, in `docs/decisions/`:

- `NNNN-<mockup>.md`: the record for people, as before.
- `NNNN-<mockup>.json`: the same record for tools. Both are written from one object, so they never disagree. Fields: `id`, `topic` (the mockup name without `-vN`, unless Claude names one), `status` (`active`, `superseded` or `revoked`), `supersedes` and `supersededBy`, `pick` (choices, labels, the recommendation and whether you followed it, your message, comments, scores and the other result fields), `rows` (the contract rows, with their selectors), `compare` (the page path without its origin, widths, themes and the match per width and theme when you approved), and `code` (the commit the contract was agreed at, the commit the build was approved at, and the files the build changed: git's diff since the agreed commit plus the files Claude's edit tools wrote).
- `NNNN-<mockup>/mockup.html` and the `files/` it uses: the mockup exactly as Claude wrote it. Above 2 MB it is left out and the record says so.

A `.md` with no `.json` beside it is a record from before vc wrote JSON. vc lists it as **legacy** and never checks it.

**Supersede and revoke.** A new build of the same topic replaces the earlier decision. When you press **Save to repo** and an active record has the same topic, or Claude passed `supersedes: "NNNN"` to `submit_contract`, the chip already says **supersedes NNNN**, and a card asks before anything changes. Allow, and the new record says `supersedes: NNNN` while the older one becomes `superseded` by it: only its status changes (its JSON status fields and its `.md` status line), nothing else in either file. Deny, and the new record is saved without touching the older one. To withdraw a decision without a replacement, run `vc decisions revoke NNNN --reason "…"`. Commit `docs/decisions/` with the change.

**Seeing them.** **History** has a **Decisions** tab: the repository's records newest first, with their status, filtered by file, topic or number. A record opens read-only with its mockup copy and its Markdown, and **Replaced by** and **Replaces** step through a supersede chain. `vc decisions --records` prints the same list in a terminal. Under them, **Skill records in this session** lists the notes the `/vc:` skills saved (see [Skills](skills.md#files-the-skills-write)); these live in the session folder, not in the repository.

**Why is this here?** `vc why <path>` prints the active records that own a file, newest first: the pick, the recommendation and whether you followed it, scores, comments, the mockup copy and the contract rows whose label or selector shows up in the file. `vc why <path>:<line>` keeps only records whose build wrote that line: git blame's commit for the line must come after the record's agreed commit and no later than the commit that added the record (or the line and the record are both not committed yet). `vc why NNNN` prints one record. `--json` prints the same as JSON. In a session Claude has the same as `mcp__vc__why`, a read-only tool that needs no approval.

**Claude knows them.** A new session starts with an index of the repository's active records in its prompt (number, topic, files and the pick; up to 40, newest first). The first time Claude edits a file an active record owns in a session, vc adds a note to that edit: the file implements decision NNNN, keep to it or say the change supersedes it. The note never blocks the edit. `/vc:redesign` and `/vc:suggest` read the records too.

### vc check

`vc check` compares the decision records with the code. It needs no Claude session and no token, so it runs in CI. It exits 0 when everything is fine, 1 on drift, and 2 when it could not run (an unknown `--base`, no Chrome for `--url`, an address that is not on this machine).

- **Always:** every record's JSON is valid, its mockup copy is there, and supersede links point both ways. A broken record is an error.
- **`--base <ref>`:** files changed since the merge base with that ref (commits and uncommitted changes) that an active record owns. Each is a warning naming the record and what to do: compare the change against the mockup, or save a new record that supersedes it. A record added or changed in the same diff is its own build, so its files are not warned about. Because it reads the git diff, it also catches changes made with shell commands that vc's edit hooks never saw.
- **`--url http://localhost:PORT`:** for each active record, vc serves the committed mockup the way the app shows it and screenshots it and the record's page path on that origin, at the recorded widths and themes. Drift is a contract row with a selector that fails (label text, dark or light), or a match more than `--tolerance` points (default 2) below the match you approved. The address must be on this machine (`localhost`, `127.0.0.1` or `[::1]`), as for Compare. Chrome comes from `VC_CHROME`, `CHROME` or the usual install paths.
- `--only 0003,0007` checks only those records, `--fail-on warn` turns warnings into failures, and `--json` prints the report as JSON. On GitHub Actions each finding is also printed as a `::warning` or `::error` annotation on the file.

A GitHub Actions job that builds the app, serves it on localhost and checks the records against it:

```yaml
decisions:
  runs-on: ubuntu-latest
  steps:
    - uses: actions/checkout@v4
      with:
        fetch-depth: 0 # vc check --base needs the base branch's history
    - uses: actions/setup-node@v4
      with:
        node-version: 22
    - run: npm ci && npm run build
    # vc itself, built once (it is not on npm).
    - run: git clone --depth 1 https://github.com/<owner>/visual-companion ../vc && npm --prefix ../vc ci && npm --prefix ../vc run build
    # Serve the built app on localhost in the background, then wait for it.
    - run: npx vite preview --port 4173 --strictPort &
    - run: for i in $(seq 30); do curl -sf http://localhost:4173 >/dev/null && break; sleep 1; done
    # On a pull_request event: static checks against the PR's base, then the live re-compare. The runner image has Chrome.
    - run: node ../vc/bin/vc check --base origin/${{ github.base_ref }}
    - run: node ../vc/bin/vc check --url http://localhost:4173
```

The static step only warns by default; add `--fail-on warn` to make it fail the job.

## Skills

vc loads its own plugin, `vc`, into every session it starts, so these commands exist only in vc. Type `/vc:` in the composer to see them. Each one is explained step by step, with screenshots, in [Skills](skills.md).

- **[`/vc:redesign <page>`](skills.md#vcredesign)** takes one page, route or component from what hurts today to an approved build, one screen per step.
- **[`/vc:explain <area>`](skills.md#vcexplain)** maps a folder, file or symbol as lanes and boxes you comment and draw arrows on, and ends with a refactor plan. It edits no project file.
- **[`/vc:triage [<PR>]`](skills.md#vctriage)** goes through a GitHub pull request's review threads as cards with the code, a recommendation and a draft reply, and posts only the replies you approve.
- **[`/vc:suggest <question>`](skills.md#vcsuggest)** answers an open "how should I do X?" with two to four option cards to pick, score and mix.
- **[`/vc:debug <symptom>`](skills.md#vcdebug)** finds a bug's cause from an evidence board, hypotheses and probes you approve, then offers fixes with a regression test.
- **[`/vc:onboard [<role or goal>]`](skills.md#vconboard)** gives someone new to the repo a route through it in reading order, one card per stop to mark "got it" or "confused", and explains the confused ones again.
- **[`/vc:testgap [<folder>]`](skills.md#vctestgap)** shows where tests are missing as a heat map of churn times uncovered lines, then one card per gap with a test sketch to mark Write, Later or Skip. It writes no test.
- **[`/vc:postmortem <incident>`](skills.md#vcpostmortem)** writes up an incident without blame: a timeline from git, deploys and the logs you paste, corrected in place; causes you draw arrows between and weigh; and actions with owners.
- **[`/vc:upgrade [<package>]`](skills.md#vcupgrade)** plans dependency upgrades as one card per package with the breaking changes that touch the repo, then runs only the install commands on the plan you send, batch by batch, and stops at the first red check.
- **[`/vc:schema [<area or table>]`](skills.md#vcschema)** maps the data model as tables in lanes with their keys and relations, then gives a card per change with its draft migration SQL and risk to mark Do, Change or Drop. It runs no migration and edits no project file.
- **[`/vc:circuit [new [<folder>] | <sheet, .kicad_pro or .net file>]`](skills.md#vccircuit)** designs a new board with you (a brief, a block diagram, part picks with datasheet values, then the connection map) and writes it as a KiCad 10 project in a new folder, checked with `kicad-cli`. On an existing project it maps the schematic as parts in lanes with their pins and nets, then gives a card per finding to mark Do, Change or Drop. It never edits an existing design and runs `kicad-cli` only on a copy in a temp folder.
- **[`/vc:perf <command>`](skills.md#vcperf)** profiles a slow command, test or local URL with a command you approve, draws the profile as a flame graph, and tries the fixes you mark Try, with before and after times. It commits nothing.
- **[`/vc:api <route or resource>`](skills.md#vcapi)** changes an HTTP API: its endpoints as boxes, designs to pick or mix per endpoint, a contract of paths, shapes and status codes, then the build checked with requests to localhost on a ✓/✗ board.

If the plugin does not load, vc prints a warning in the terminal it was started from, and the `/vc:` commands are missing.

## Mixed picks are shown before they are built

When you take a part from another option (**Use this header**), you have not seen that combination yet. The quickest way to see it is **Show combined** on your pick before you send: then there is nothing to wait for. Without it, vc refuses Claude's edits to files in the project folder, in every session and every permission mode, and tells Claude to show the combined screen first. Send that new version of the screen as a plain pick (no new mix, not **Defer** or **Ask someone else**) and edits go through again. A screen with a new mix moves the check to that screen.

To build without the combined screen, tell Claude so. It then asks on a **Build without the combined mockup** card; **Allow** lets edits through for that screen, **Deny** keeps the check. The check covers Edit, Write, MultiEdit and NotebookEdit, and Bash commands that plainly write a project file (a redirection or heredoc into it, `tee`, `cp` or `mv` onto it, `sed -i`, `git apply`). A write vc cannot recognise in a command (`npm run build`, a script, a path built from a variable) is not checked: there the rule lives in Claude's instructions only. Files in vc's own artifact folder are never checked.

## Several questions at once

Claude, its subagents and `vc show` from a terminal can each have a screen waiting at the same time (up to 8). They wait side by side, and you answer them in any order. With two or more waiting, the screen header shows **Inbox** with a count (<kbd>I</kbd>): its list names each screen, who asked (Main, the subagent's description, or Terminal) and how long it has waited, the least sure questions first (low, then medium confidence), then the oldest. Click one to open it; what you picked on the others stays put. After **Send**, the next one in that order opens. A new screen opens by itself unless you are in the middle of one (picked, typed or commented and not sent yet); then it waits in the inbox and a note above the footer names it. Each asker has one screen open: a new one from the same asker replaces its last. A subagent's screens close when it ends.

## Screens that do not wait

Some screens are for watching rather than answering: a progress board during a long build, a contract checklist that ticks itself off, findings you go through at your own pace. Claude shows those with `wait: false` and goes on working. The screen stays in the pane like any other; Claude can update it in place (`update_screen`), and what you picked, typed or commented stays put when it does. When you press **Send**, your answer reaches Claude as a chat message, after the turn it is in. **Stop** ends the turn but leaves such a screen open; a newer screen from the same asker, **Back to CLI** or a switch of session closes it.

## Questions

When Claude asks a question with `AskUserQuestion`, the options and their HTML previews appear side by side in the pane. Pick one, or type your own answer under **Other**.

![A question with two layout previews side by side](images/question.png)

## Approvals

Tools your permission rules don't already allow show up as a card in the chat:

![An approval card for a Bash command with Allow, Always and Deny buttons](images/approval.png)

- **Allow:** run it once.
- **Always:** run it and add the suggested rule for this session only.
- **Deny…:** refuse, with an optional note that Claude reads.

Every open tab sees the same cards; the first answer wins.

## Subagents

While Claude's subagents (the Agent tool) run, a bar above the message box says how many, names the newest, and shows its latest tool call. Background subagents keep the bar up after Claude's turn ends. Each Agent line in the chat names the subagent and has a **View ›** button.

![The chat with two Agent lines and the bar above the message box: 1 agent running, Explore · Map the account settings page, reading Toolbar.tsx](images/subagent-bar.png)

**View ›** opens the viewer. It lists every subagent of the session, newest first, with its status, time, tool calls and tokens. For the one you pick it shows the prompt, what the subagent wrote and each tool call as it runs. When the subagent ends you get its result (a foreground subagent) or its summary (a background one). Esc closes the viewer. vc keeps the last 300 steps of each subagent, and the list starts empty when you switch sessions.

**■ Stop** in the bar (the subagent it shows) or in the viewer (the one you picked) stops that one subagent; Claude's turn goes on. Under a subagent's steps the viewer has a box for a note to Claude about it. Pin steps (📌, on hover) to quote them with it. The note reaches Claude as a chat message naming the subagent, even mid-turn; you cannot write to a subagent directly, so Claude decides whether to pass it on (with SendMessage) or act on it.

![The subagent viewer: a running Explore agent selected, with its notes and tool calls, and a finished general-purpose agent in the list](images/subagents.png)

## Model, effort and mode

The menu in the top bar shows the model, the effort level and the permission mode in effect. Click it to switch any of them mid-session; the change applies from Claude's next response. **Default** goes back to what your settings say. Effort lists only the levels the selected model takes.

The mode menu offers `default`, `acceptEdits`, `plan` and `auto` (never `bypassPermissions`). It warns when a mode lowers approvals: `acceptEdits` runs file edits without a card, and `auto` lets a classifier approve most tools. The menu always shows what Claude Code reports in effect, so a change it refuses snaps back with an error. The values carry over to a rewind, a fork from History, a new session and a resume.

## Alerts

While the vc tab is hidden, its title counts what needs you: `(2) Visual Companion` means two things happened, such as an approval card, a question, a new screen, a finished turn or an error. The count clears when you come back to the tab. What was already there when the tab connected or reconnected does not count.

The bell (🔕 / 🔔) in the top bar adds two optional alerts, both off until you turn them on:

- **Desktop notification:** the browser asks for permission when you tick it, not before. Clicking a notification brings the tab forward. If notifications are blocked for the page, allow them in the browser's site settings.
- **Sound:** a short chime, played once as a sample when you turn it on. Browsers play sound only after you have clicked or typed in the page once since it loaded.

The choice is kept in this browser's local storage (`vc.alerts`).

## Exporting a session

**⇩ Export** in the top bar downloads the whole session as one HTML file (`<folder>-vc-<date>.html`) to share with someone who was not there. It holds every screen shown, in order, each as a static copy with your picks marked, and under each one what you sent: the picks, the recommendation and whether you followed it, mixed-in parts, the answer (deferred or asked someone else), your message, the score table, comments and drawings with their cropped images. Build contracts and approved builds come last. Screens you did not send are marked as such.

The file needs nothing else: images are inlined, and it opens offline in any browser. Nothing in it runs: each screen sits in a sandboxed frame without scripts, and the page loads nothing from the network, so a screen's live parts (sliders, fields filled in, score buttons) show as Claude wrote them. A copy is also saved as `export.html` in the session's artifact folder; the button's tooltip gives the path.

![An exported session: the header screen with option B marked as picked, and the pick, the recommendation and the message under it](images/export.png)

## Resuming

If Claude Code stops under vc (it crashed or was killed), the pane says the session stopped and offers **Resume session** and **New session**. Resume starts Claude Code again on the same session, in place: the chat and the screens stay, and the conversation goes on under the same session id.

When vc itself stops (Ctrl-C, idle for 4 hours, or Claude Code stopped), it prints how to continue:

```text
To continue this session: cd ~/projects/shop-web && vc --continue
  (or in a terminal: claude --resume <session-id>)
```

`vc --continue` reads the last session vc ran in that folder from `.visual-companion/last-session.json` in the artifact folder and resumes it in place with the same trust answer. It refuses to run from another folder, since Claude Code keeps sessions per folder. After **Back to CLI** the terminal may be appending to the same session, so `--continue` continues it as a copy instead; `vc --continue --force` resumes it in place once you have closed the terminal session.

## Leaving

**⟲ Back to CLI** denies anything still waiting, stops the turn and shows the `claude --resume` command that continues the session in a terminal.

Started with `vc --fork`, vc runs a copy of your session and never writes to the original. **Back** returns to the original, not to the copy: vc writes `handback.md` in the session folder, with the copy's session id, the last pick, each build contract's state and file, the decision log and Claude's last reply, and prints one line that names it. When vc ran as a background job of that session, the line reaches it as soon as vc exits; otherwise copy the line from the hand-over page into the session. From the Claude desktop app, Back shows the original session where it is (`claude://code/continue`), so no second copy appears in the sidebar. `vc --back-to copy` hands over the copy instead; the original is then the older one.

If you close the last tab, open approvals are denied and the screen is cancelled after 30 seconds. The server stops on its own after 4 hours idle.
