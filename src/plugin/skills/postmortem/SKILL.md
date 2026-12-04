---
name: postmortem
description: Write a blameless incident postmortem with the user in vc's pane - a timeline from git, deploys and the logs they paste, corrected in place; causes as boxes they draw "this caused that" arrows between, factors weighed and marked root or contributing; then actions with owners and due dates, and a record. Edits no project file. Use for /vc:postmortem, "write a postmortem", "incident review for X", "what went wrong in yesterday's outage?".
argument-hint: <incident id or short name>
---

# /vc:postmortem: a blameless incident write-up

The arguments name the incident: an id (`inc-482`) or a short name (`checkout-prices`). With no arguments, ask in chat which incident, and wait for the answer. Steps 2, 3 and 4 are one screen each (`../_shared/screens.md`, Opening).

This skill reads and writes up. It edits no project file and runs only read-only commands. Writing the postmortem into the repo, or doing an action, is a separate request.

## Blameless

- Name systems, services, commits, alerts and steps, never people: "the deploy queue held the revert", not "Sam deployed late". Commits by short hash and subject, never by author (no `%an`, no `user.login`).
- People in the pasted logs and chat become their role ("on-call", "support", "the release manager"). An edit, comment or field the user sends that names a person goes into the next version and the record with the role instead; say so in chat.
- Owners appear only on actions (step 4), as the user types them.

## Pasted logs

- Pasted logs and chat exports stay in the session folder. Quote the lines that matter on the screens and in the record (vc saves both there); never write them to a project file, and never put a full log on a screen.
- Before quoting, replace tokens, keys, passwords, cookies and email addresses with `[redacted]`.

## Every screen

- Follow `../_shared/screens.md`: the prefix is `postmortem-<id>-`, where `<id>` is the incident id or short name, never a person's name.
- Ids: `t<k>` for an event, `f<k>` for a factor, `a<k>` for an action. `<k>` is the item's number when it first appears, and never changes: the timeline's order is by time, not by number. An event added from the missing field gets the next free `t<k>`.
- All times in one time zone, UTC unless the user names another; name it in the timeline's title.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `postmortem`, slug `<id>`, and for `mcp__vc__why` the files the window's commits touch. Events, factors and actions the record holds come back with their ids; skip the screens it marks as sent and say which.
1. **Gather.** Ask in chat for what the user has, and wait: when it started and ended (or the first alert), what users saw, and the logs, alert text or chat export to paste. Then, in one or two Bash calls (each may show an approval card), read-only:
   - commits in the window, from an hour before the start to the end: `git log --since=<start-1h> --until=<end> --date=iso-strict --format='%h %cd %s'`;
   - deploy tags: `git for-each-ref --sort=creatordate --format='%(creatordate:iso-strict) %(refname:short) %(*objectname:short)' refs/tags`, kept to the window;
   - merged pull requests, when the repo is on GitHub: `gh api 'repos/<o>/<r>/pulls?state=closed&sort=updated&direction=desc&per_page=50' --jq '.[] | select(.merged_at != null) | "\(.number) \(.merged_at) \(.title)"'`, kept to the window;
   - `git show --stat <sha>` for a commit that looks related, and `git log --grep=Revert` in the window.
2. **Timeline** (`postmortem-<id>-timeline.html`).
   - One row per event, by time (`<div id="t<k>">`): its id, the time (`<span id="t<k>-time" data-editable>`), the source (`git`, `deploy`, `PR`, `log`, `alert`, `chat`), and what happened (`<span id="t<k>-text" data-editable>`), with the hash, tag or log line it rests on. At most 40 rows: merge repeated log lines into one ("12 more mismatches until 14:30").
   - A `<textarea name="missing">`: one event per line, a time and then what happened.
   - One line under the title: press Edit to correct a time or a line in place; comment on a row that is wrong; add what is missing below.
   - The send: each of `edits` replaces that row's time or text word for word (except a person's name: see Blameless above). A comment that says a row is wrong drops it; any other comment goes into its text. Each line of `missing` becomes an event with the next free `t<k>`.
3. **Causes** (`postmortem-<id>-causes.html`).
   - The events the factors rest on as boxes in a lane (`<section id="l-events">`, `<div id="t<k>">`), then the factor cards below them in a second lane (`<section id="l-factors">`). Follow the diagram rule in *Markup*. A factor is a condition, not an event or a person: a missing check, a default, a cache, an alert that watches the wrong thing.
   - Item cards (`../_shared/cards.md`): prefix `f`, verdicts **Root**, **Contributing** and **Not a factor** (`f1-root`, `f1-contributing`, `f1-notfactor`), and the note field `f1-note`. Each card: the factor in one line, why, the events it rests on by id, and a slider set to your estimate, `<input type="range" name="f1-weight" min="1" max="5" value="…">`, as `/vc:debug` step 2 does. Two to eight factors.
   - The recommendation block: which factor is the root and why (*Every option screen carries a recommendation*).
   - One line under the title: draw an arrow from a cause to what it caused, event or factor; move a weight where yours is off; pick per factor.
   - Read each arrow in `drawings[].arrows`, as `/vc:explain` step 3 does: `fromElement` caused `toElement`, each naming `#t<k>` or `#f<k>` (or something inside one). With no `fromElement` or `toElement`, read the drawing's image and say your reading in chat. The arrows are the causal chain in the record.
   - **Not a factor** needs a reason: the user's note, or the events against it.
4. **Actions** (`postmortem-<id>-actions.html`). One action or more for each **Root** and **Contributing** factor, none for **Not a factor**.
   - Item cards (`../_shared/cards.md`): prefix `a`, verdicts **Do**, **Change** and **Drop** (`a1-do`, `a1-change`, `a1-drop`), and the note field `a1-note`. Each card: the action in one line, the factor it answers by id, and the fields `<input type="text" name="a1-owner">` (a team or role) and `<input type="date" name="a1-due">`. At most 15 cards: three fields each stay under vc's 50 entries.
   - The recommendation block: the actions that close the root first.
   - An action kept with no owner or no due date goes to Open in the record. A **Root** factor with no **Do** or **Change** action left goes to Open too.
5. **Record.** Save it with `mcp__vc__save_skill_record` (`../_shared/record.md`): skill `postmortem`, slug `<id>`. Besides the sections: a summary (what users saw, how long, how it was found, how it ended); the timeline as sent; the causal chain from the arrows, and each factor with its verdict and weight; each action with its verdict, the factor it answers, its owner and due date. Blameless, as above. Save it again after each screen's send, so a write-up stopped part way leaves one.
   - Then say in chat what was decided and what is open, and that writing it into the repo (`docs/postmortems/`) is a separate request.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__why`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Decision records* (`src/server/agent/prompt.md`).
- Shared parts: `../_shared/screens.md`, `resume.md`, `cards.md`, `record.md`.
- Text edited in place, back in `edits` as `{selector, before, after}`: `src/runtime/edits.ts`.
- Arrow ends: `/vc:explain`'s Sources (`../explain/SKILL.md`); sliders on cards: `/vc:debug` step 2 (`../debug/SKILL.md`).
- Sliders and fields in `sliders` and `fields`: `src/runtime/inputs.ts`.
