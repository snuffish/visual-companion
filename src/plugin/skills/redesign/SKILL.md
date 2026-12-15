---
name: redesign
description: Redesign one page or component of the app with the user in vc's pane, one screen per step, from pains to a compared build. Use for /vc:redesign, "redesign this page", "rework the settings screen", "the dashboard needs a new layout".
argument-hint: <page, route or component>
---

# /vc:redesign — redesign a page, one screen per step

The user named a page, route or component in the arguments. With no arguments, ask in chat which page, and wait for the answer. Take the page through the steps below. Each step is one screen (`../_shared/screens.md`, Opening).

Follow `../_shared/screens.md` on every screen, and the app prompt sections *Mockups that will be built* and *Compare (after building)*.

## Every screen

- Open with a recommendation block, and mark the recommended option (*Every option screen carries a recommendation*).
- The file-name prefix is the page's slug (`settings-pains.html`, `settings-directions.html`).
- When the user gave a reference image, match its character first (how much is light and how much dark, symmetry, density) before its details. Each new version must differ visibly from the one before.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `redesign`, `<slug>` the page's slug, and the page's component file for `mcp__vc__why`. When an active record owns the page, this redesign replaces it: say so in chat now.
1. **Read.** Read the page's component and its siblings: the controls, colours, spacing and density they use. Draw every screen after this in that look (*Mockups that will be built*, point 1).
2. **Pains.** Show today's page as a mockup with numbered regions. Ask what hurts: a multiselect of pains per region, who uses the page (audience), and a free-text field.
3. **Directions.** Show 2–4 full-page sketches that answer the pains differently, one per row. Add `data-criteria` with the trade-offs that matter here (for example "Effort, Clarity, Fit") so the user can score them. Mark the parts the options share with the same `data-part` names, so the user can mix them. Open the screen with the how-to above the recommendation (`../_shared/screens.md`).
4. **Mix.** If the result has a `mix`, follow `../_shared/mix.md`: the combined page is a new version of the directions screen.
5. **Detail.** Show the detail choices the chosen direction still leaves open (labels, empty-field text, icon or text, button order) as option groups, each with the recommended option marked (*Every option screen carries a recommendation*).
6. **States.** Show the empty, loading, error and first-visit states of the page. Ask "Is each of these right?" with a field for notes per state.
7. **Contract.** Show the chosen direction with the detail choices and states applied, as a new version of the directions screen, and wait for a plain send. Then call `mcp__vc__submit_contract` on that file. Name each departure from the sibling look in its row's `look`. Fix rows with notes and submit again until the state is `agreed`.
8. **Build, then compare.** Before you edit any project file, ask with AskUserQuestion on every run where the build runs: here in vc, or in a separate Claude Code session. Mark neither option recommended. For a separate session, save the run's record now (step 9) with a **Build** section: the files to touch, the contract's file and the state the compare needs. Give the user the record's path and stop. The compare then runs in this vc session, or in a vc run that continues it. For here, build the page. Bring it to the state the mockup shows (`compare_screen` cannot click: when that state needs clicks, such as a panel that opens from a button, mount the real component on canned data in a throwaway Vite page under a git-ignored folder, on a port vc does not reserve, and delete it after the compare) and call `mcp__vc__compare_screen` on the contract's file (*Compare (after building)*). Fix each ✗ and compare again. The redesign is done only when the result says `approved: true`.
9. **Record.** Tell the user they can press **Save to repo** on the contract chip, which writes the decision record into the repository; vc does not commit it. When step 0 found an active record for this page, the new record supersedes it: pass `supersedes: "NNNN"` on `mcp__vc__submit_contract` in step 7 when its topic differs from this mockup's name (the same topic is found on its own); the chip says "supersedes NNNN" and a card asks the user before the old record is marked.
   Save the run's record with `mcp__vc__save_skill_record` (`../_shared/record.md`): skill `redesign`, slug the page's slug. Besides the sections: the pains picked per region, the direction and the detail picks, each with its screen file name, the contract's file and state, the compare result, and the decision record's file once the user saved it. Step 0 of a later run reads it.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__submit_contract`, `mcp__vc__compare_screen`, `mcp__vc__skip_combined_mockup`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Mockups that will be built*, *Compare (after building)* (`src/server/agent/prompt.md`).
- Mixed-pick gate: `src/server/decisions/mix-gate.ts`.
