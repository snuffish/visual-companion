---
name: redesign
description: Redesign one page or component of the app with the user in vc's pane, one screen per step, from pains to a compared build. Use for /vc:redesign, "redesign this page", "rework the settings screen", "the dashboard needs a new layout".
argument-hint: <page, route or component>
---

# /vc:redesign — redesign a page, one screen per step

The user named a page, route or component in the arguments. With no arguments, ask in chat which page, and wait for the answer. Take the page through the steps below. Each step is one screen in the pane (`mcp__vc__show_screen`), and each ends when the user presses Send. Do not move to the next step before that send, and do not stack two steps on one screen.

The markup, inputs, versions and result fields are in the app prompt (sections *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Mockups that will be built* and *Compare (after building)*). Follow them; this skill does not repeat them.

## Every screen

- Open with a recommendation block, and mark the recommended option (*Every option screen carries a recommendation*).
- Start every screen file name with the page's slug (`settings-pains.html`, `settings-directions.html`), so `decisions.md` shows which page each pick was for.
- A result with a `defer` or `delegate` verdict leaves that question open: list it in chat as open, build nothing that depends on it, and continue with the steps that do not.
- When the user gave a reference image, match its character first (how much is light and how much dark, symmetry, density) before its details. Each new version must differ visibly from the one before.

## Steps

0. **Resume.** Read `decisions.md` (beside `results.jsonl`, one folder above the screens folder) and the page's picks in it. Then call `mcp__vc__why` on the page's component file: it reads the JSON records in `docs/decisions/` (*Decision records*) and names the active ones that own it, with their pick, scores and mockup copy. Read a record's `.json`, not its `.md`, for more. Skip every step already decided for this page, and say which you skipped. When an active record owns the page, this redesign replaces it: say so in chat now.
1. **Read.** Read the page's component and its siblings: the controls, colours, spacing and density they use. Draw every screen after this in that look (*Mockups that will be built*, point 1).
2. **Pains.** Show today's page as a mockup with numbered regions. Ask what hurts: a multiselect of pains per region, who uses the page (audience), and a free-text field.
3. **Directions.** Show 2–4 full-page sketches that answer the pains differently, one per row. Add `data-criteria` with the trade-offs that matter here (for example "Effort, Clarity, Fit") so the user can score them. Mark the parts the options share with the same `data-part` names, so the user can mix them. Open the screen with a four-line how-to above the recommendation: pick one option, score it on the rating rows, mix by hovering a part in another option and pressing its "Use this …" button (name the parts), then Send.
4. **Mix.** If the result has a `mix` with `mixSeen: true`, the user already looked at it combined in the screen: go on with that combination (its markup is in the outcome's `combined` file), unless the swapped parts clash visibly. Otherwise show the combined page as a new version of the directions screen before anything else, and wait for a plain send of it (no new `mix`). vc denies project edits until then. If the user wants to skip that screen, call `mcp__vc__skip_combined_mockup`; it asks them on a card.
5. **Detail.** Show the detail choices the chosen direction still leaves open (labels, empty-field text, icon or text, button order) as option groups, each with the recommended option marked (*Every option screen carries a recommendation*).
6. **States.** Show the empty, loading, error and first-visit states of the page. Ask "Is each of these right?" with a field for notes per state.
7. **Contract.** Show the chosen direction with the detail choices and states applied, as a new version of the directions screen, and wait for a plain send. Then call `mcp__vc__submit_contract` on that file. Name each departure from the sibling look in its row's `look`. Fix rows with notes and submit again until the state is `agreed`.
8. **Build, then compare.** Build the page. Bring it to the state the mockup shows (`compare_screen` cannot click: when that state needs clicks, such as a panel that opens from a button, mount the real component on canned data in a throwaway Vite page under a git-ignored folder, on a port vc does not reserve, and delete it after the compare) and call `mcp__vc__compare_screen` on the contract's file (*Compare (after building)*). Fix each ✗ and compare again. The redesign is done only when the result says `approved: true`.
9. **Record.** Tell the user they can press **Save to repo** on the contract chip, which writes the decision record into the repository; vc does not commit it. When step 0 found an active record for this page, the new record supersedes it: pass `supersedes: "NNNN"` on `mcp__vc__submit_contract` in step 7 when its topic differs from this mockup's name (the same topic is found on its own); the chip says "supersedes NNNN" and a card asks the user before the old record is marked.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__submit_contract`, `mcp__vc__compare_screen`, `mcp__vc__skip_combined_mockup` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Mockups that will be built*, *Compare (after building)* (`src/server/agent/prompt.md`).
- Mixed-pick gate: `src/server/decisions/mix-gate.ts`.
