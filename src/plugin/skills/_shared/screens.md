# Every screen

Covers: the opening of a skill, screen file names, ids, one decision per screen, the how-to line, and `defer` / `delegate`. A skill that points here names its file-name prefix and what its `<slug>` names; its own steps say which steps are screens.

The markup, inputs, versions and result fields are in the app prompt (sections *show_screen*, *Markup* and *Every option screen carries a recommendation*). Follow them; this skill does not repeat them.

## Opening

- With no arguments, ask in chat what the skill's arguments name, and wait for the answer.
- Each step that shows a screen is one screen (`mcp__vc__show_screen`), and each ends when the user presses Send. Do not move to the next step before that send, and do not stack two steps on one screen.

## File names and ids

- Start every screen file name with the skill's prefix (`explain-<slug>-`, so `explain-server-map.html`), so `decisions.md` shows which `<slug>` each pick was for.
- Ids are slugs (`n-session-hub`, not `n-session/hub.ts`). Every id is unique, and stays the same on later versions of a screen.

## One decision per `.options`

- One decision per screen: choices come back as one flat list, so a second decision gets its own screen.
- A screen with one decision per item uses item cards: `../_shared/cards.md`.

## How-to

- Above the recommendation block, a four-line how-to, when the screen has criteria or parts: pick one option; rate it on the rating rows; take a part from another option with its "Use this …" button (name the parts), when the screen has parts; then Send.

## `defer` and `delegate`

- A result with a `defer` or `delegate` verdict leaves that question open: list it in chat as open, build nothing that depends on it, and continue with the steps that do not.
