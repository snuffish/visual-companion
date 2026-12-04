---
name: explain
description: Map a code area in vc's pane as lanes and boxes the user comments on and draws "move X to Y" arrows over, then confirm each move and write a refactor plan. Edits nothing. Use for /vc:explain, "map this folder", "show me how src/server hangs together", "I want to move things around in this area".
argument-hint: <folder, file or symbol>
---

# /vc:explain: map a code area, then plan the refactor

The user named a folder, file or symbol in the arguments. With no arguments, ask in chat which area, and wait for the answer. Take the area through the steps below. Steps 1 to 4 are one screen each (`mcp__vc__show_screen`), and each ends when the user presses Send. Do not move to the next step before that send.

This skill reads and plans. It edits no project file: building the plan is a separate request.

The markup, inputs, versions and result fields are in the app prompt (sections *show_screen*, *Markup* and *Every option screen carries a recommendation*). Follow them; this skill does not repeat them.

## Every screen

- Start every screen file name with `explain-<slug>-`, where `<slug>` names the area (`explain-server-map.html`), so `decisions.md` shows which area each pick was for.
- Ids are slugs: `l-<slug>` for a lane, `n-<slug>` for a box (`n-session-hub`, not `n-session/hub.ts`). Keep an id → path list in your notes. Every id is unique, and stays the same on later versions of a screen.
- Follow the diagram rule in *Markup*. A comment or arrow end then names `#n-…` (a box, or something inside one) or `#l-…` (a lane).
- A result with a `defer` or `delegate` verdict leaves that screen's question open; on the moves screen, every move on it. List them in chat as open and plan the rest.

## Steps

0. **Graph.** A file or symbol: map the folder that holds it, and mark its box. Find the files under the area and the imports between them. Run the commands in one or two Bash calls, since each call may show the user an approval card.
   - When a `.codegraph/` folder sits at or above the working directory, call that folder `<root>` (it can sit above the repo). Run `codegraph status <root>` first, and say so when the index is older than HEAD. Then `codegraph files --json --format flat -p <root> --filter <area>` lists the files (`[{path, language, nodeCount, size}]`), and `codegraph callees --json -p <root> -f <file> <symbol>` gives a top export's callees (`callees[].filePath`). `--filter` and the paths in the JSON are relative to `<root>`, not to the working directory.
   - With no index, list the files and take the edges from relative imports: `rg -o --no-heading -r '$1' "from [\"'](\.[^\"']+)[\"']" <area>` prints `file:import` per line, multi-line imports included.
   - When neither gives edges (another language, no index), map the files alone and say the edges are missing.
1. **Map** (`explain-<slug>-map.html`).
   - A recommendation block: the two or three things you would change in this area, and why.
   - One lane per folder one level under the area: `<section id="l-…">` with the folder name.
   - One box per file in its lane: `<div id="n-…">` with the path, its top exports, its in and out import counts, and a chip per import target (`→ hub`).
   - At most 25 boxes. Past that, keep the most connected files and collapse the rest of each lane into one `+N more` box with its own id.
   - Draw edges as lines only with 12 boxes or fewer, in one SVG layer (*Markup*). Above that, the chips carry the edges.
   - A `<textarea name="goal">`: what the user wants from the refactor.
   - One line under the title: comment on a box to ask or note something; draw an arrow from a box to a lane or to another box to move it.
2. **Zoom** (`explain-<slug>-<node>.html`, optional). When a comment asks to zoom into a box, or a box has more than 15 symbols, show its symbols as boxes under the same id rule. Step 3 then takes the arrows and comments from both screens.
3. **Moves** (`explain-<slug>-moves.html`). One card per arrow and per comment that asks for a change. When the user asks you to use your own recommendations instead of their arrows, or along with them, make one card per change in the map's recommendation block.
   - Read each arrow: `toElement` starting `#l-` is a move into that lane's folder. Starting `#n-`, it could be a move beside that file, a merge or a dependency: name your reading on the card. With no `toElement`, read the drawing's image and name your guess on the card.
   - The card says what changes ("Move `screens/caps.ts` to `session/`"), the files whose imports change, and the risk. Find them with `codegraph node -p <root> -f <file> --symbols-only`, which gives the count of dependents and names the first eight. For every file, or with no index, search import lines for the file's base name: `rg -l "from [\"'].*/<base>(\.js)?[\"']" <src>`.
   - Before writing a card, check the imports the move adds: for each file the moved code imports, `rg -l "from [\"'].*/<target-base>(\.js)?[\"']" <that file>`, where `<target-base>` is the base name of the file the code moves into. A hit is a new cycle, type-only imports included. Pick another target (the caller's own file, or injection through deps the way an existing sibling does it), and name the cycle on the card.
   - Each card is its own `.options` container with **Do**, **Change** and **Drop**, and the recommended one marked (*Every option screen carries a recommendation*). Give each card its own choice values (`data-choice="m1-do"`, `m1-change`, `m1-drop`): choices come back as one flat list.
   - A note field per card (`<textarea name="m1-note">`), for what **Change** should be.
4. **After** (`explain-<slug>-map-v2.html`). The map with the **Do** moves applied and each **Change** as the note asked, as a new version of the map screen. Wait for a plain send; a new comment or arrow on it goes back to step 3 for that move.
5. **Plan.** Write the refactor plan: the moves in order, the import rewrites per move, and the tests to run after each. Give it in chat, and write it as `refactor-<slug>.md` beside `decisions.md` (one folder above the screens folder). Open moves from step 3 go in a list at the end. Edit no project file.

## Sources

- Tool: `mcp__vc__show_screen` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation* (`src/server/agent/prompt.md`).
- Arrow ends: the first element in markup order that holds the point, named by `selectorFor` from the nearest unique `id` (`src/runtime/draw.ts`, `elementsIn` and `elementAt`; `src/runtime/dom.ts`, `selectorFor`). Pinned in `tests/runtime/draw.test.ts`, "arrow ends on a diagram".
- Choices as one flat list of values: `src/runtime/inputs.ts`, `choices`.
