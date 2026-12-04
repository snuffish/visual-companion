---
name: debug
description: Debug a bug with the user in vc's pane as an evidence board, hypotheses scored on likelihood and test cost, an approved probe plan, a results board that loops, then fix options with a regression test. Edits no project file except approved probes, removed again. Use for /vc:debug, "help me debug this", "why does X fail?", "find the cause of this bug", a failing test or an error the user pastes.
argument-hint: <symptom, error or failing test>
---

# /vc:debug: find a bug's cause with evidence, then pick a fix

The user named a symptom, an error or a failing test in the arguments. With no arguments, ask in chat what fails, and wait for the answer. Take it through the steps below. Steps 1 to 5 are one screen each (`../_shared/screens.md`, Opening); step 4 does not block.

Edit no project file before step 5's pick, except the temporary log lines of a probe plan the user sent (step 3). Never run a probe that was not on the sent probe screen, and never leave a `vc-debug` line in the tree.

## Every screen

- Follow `../_shared/screens.md`: the prefix is `debug-<slug>-`, where `<slug>` names the symptom in a few words (`debug-login-500-evidence.html`).
- Ids: `e<k>` for a fact on the evidence board, `h<k>` for a hypothesis, `p<k>` for a probe. A probe keeps its hypothesis's number (`p2` probes `h2`). Ids never change between versions, so a fact or hypothesis keeps its id when the loop in step 4 adds new ones.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `debug`, slug `<slug>`, and the files the symptom points at for `mcp__vc__why`. A hypothesis the record lists as ruled out, with its evidence, does not come back, unless new evidence reopens it: then say which evidence.
1. **Evidence** (`debug-<slug>-evidence.html`). Before this screen, run read-only commands only (read files, `git log`, `git diff`, run the failing test as it is, read logs); one or two Bash calls, since each call may show the user an approval card.
   - The symptom in one line; how to reproduce it, or "not reproduced"; the error text; the recent commits on the files involved (`git log -n 10 -- <files>`); the relevant log lines.
   - Each fact is a box with its id (`<div class="wf-fact" id="e1">`), so the user can comment "not true" or add context on it.
   - A `<textarea name="facts">` for facts the user knows.
   - One line under the title: comment on a fact to correct it; add what you know below.
   - A comment that says a fact is wrong removes it from the evidence; a fact from the field gets the next `e<k>`.
2. **Hypotheses** (`debug-<slug>-hypotheses.html`). Two to six item cards (`../_shared/cards.md`): prefix `h`, verdicts **Probe**, **Rule out** and **Not sure** (`h1-probe`, `h1-ruleout`, `h1-unsure`), and the note field `h1-note`.
   - Each card: the cause in one line; the evidence for and against it, by fact id (`e2`, `e5`); the probe that would settle it.
   - Two sliders per card, set to your estimate, so the user can correct it: `<input type="range" name="h1-likelihood" min="1" max="5" value="…">` and `name="h1-cost"` (test cost, 1 cheap to 5 dear). Not `data-criteria`: on a card's `.options` it would rate each verdict, not the hypothesis.
   - The recommendation block: probe the likeliest cheap one first, and mark that card's **Probe** with `data-confidence` (*Every option screen carries a recommendation*).
   - When `mcp__vc__why` names an active decision record that owns a file a cause is in, name the record on that card: the fix may go against a decision.
   - **Rule out** with no probe needs a reason: the user's note, or the facts against it. A **Not sure** card stays for the next round.
3. **Probe plan** (`debug-<slug>-probes.html`). One card per hypothesis picked **Probe** (`../_shared/cards.md`): prefix `p`, verdicts **Run**, **Change** and **Skip** (`p1-run`, `p1-change`, `p1-skip`), and the note field `p1-note` for what **Change** should be.
   - Each card: the exact command in a `<pre>`, or the temporary log line and the file and line it goes in; what each outcome would show.
   - A temporary line carries a `vc-debug` marker comment in the file's own comment syntax (`// vc-debug`, `# vc-debug`).
   - One line at the top: "Send runs the probes marked Run exactly as shown; a temporary line goes in with a vc-debug marker and is removed before the results ask."
   - Sending this screen approves exactly what it shows, and nothing else. A **Change** card comes back as a new version of this screen, not as a changed probe run unseen. Commands still go through vc's approval cards: this screen is the user's consent to the plan, not a way around the cards.
4. **Results** (`debug-<slug>-results.html`, `wait: false`). Show it before the first probe runs, then keep it current with `mcp__vc__update_screen` while the probes run:
   - per probe, its output (the first 40 lines) and what it shows;
   - per hypothesis, confirmed, ruled out or open, with the facts it rests on (new facts get the next `e<k>`).
   - When the probes are done: remove every `vc-debug` line, run `git diff` and show on the screen that none is left, and only then ask: one `.options` with **Fix it** (`results-fix`) when a hypothesis is confirmed, **Another round** (`results-again`), and the recommended one marked.
   - The send: a confirmed hypothesis and **Fix it** go to step 5. All ruled out, or **Another round**, go back to step 2 as a new version of the hypotheses screen with the new evidence.
5. **Fix options** (`debug-<slug>-fix.html`). Option cards as in `/vc:suggest` step 3, in one `.options` container:
   - two to four fixes, each with the files it changes and the regression test that would have caught the bug;
   - the recommendation block, and the recommended fix marked (*Every option screen carries a recommendation*);
   - when the fixes are built from parts (`data-part`), the how-to (`../_shared/screens.md`), and a `mix` as in `../_shared/mix.md`: the combined fix is `debug-<slug>-fix-v2.html`.
6. **Record.** Save it with `mcp__vc__save_skill_record` (`../_shared/record.md`): skill `debug`, slug `<slug>`. Besides the sections: the symptom; the cause and the facts for it; each hypothesis ruled out, with its id and why; the fix picked and its test; and what is still open.
7. **Go on.**
   - The bug came up inside a task the user asked for: fix it with the pick, regression test first, and continue that task.
   - Asked on its own: give the next steps for the pick in chat (the files, the test, how the result is checked), and stop. Building it is a separate request.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__update_screen`, `mcp__vc__why`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Decision records* (`src/server/agent/prompt.md`).
- Shared parts: `../_shared/screens.md`, `resume.md`, `cards.md`, `mix.md`, `record.md`.
- A comment names the nearest unique `id`: `src/runtime/dom.ts`, `selectorFor`.
