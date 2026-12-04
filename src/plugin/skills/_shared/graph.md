# Graph

Covers: finding the files of an area and the imports between them, and drawing them as lanes and boxes. A skill that points here names its area and what each box shows besides the path.

## Files and edges

Run the commands in one or two Bash calls, since each call may show the user an approval card.

- When a `.codegraph/` folder sits at or above the working directory, call that folder `<root>` (it can sit above the repo). Run `codegraph status <root>` first, and say so when the index is older than HEAD. Then `codegraph files --json --format flat -p <root> --filter <area>` lists the files (`[{path, language, nodeCount, size}]`), and `codegraph callees --json -p <root> -f <file> <symbol>` gives a top export's callees (`callees[].filePath`). `--filter` and the paths in the JSON are relative to `<root>`, not to the working directory.
- With no index, list the files (`git ls-files <area>`) and take the edges from relative imports: `rg -o --no-heading -r '$1' "from [\"'](\.[^\"']+)[\"']" <area>` prints `file:import` per line, multi-line imports included.
- When neither gives edges (another language, no index), use the files alone and say the edges are missing.
- A file's dependents are the files whose edges point at it. Rank by them when the skill asks for the most connected files.

## Lanes and boxes

- One lane per folder one level under the area: `<section id="l-…">` with the folder name.
- One box per file in its lane: `<div id="n-…">` with the path and what the skill names. Ids are slugs of the file name (`n-cart`, `n-session-hub`); keep an id → path list in your notes.
- At most 25 boxes. Past that, keep the files the skill ranks first and collapse the rest of each lane into one `+N more` box with its own id.
- Draw edges as lines only with 12 boxes or fewer, in one SVG layer (*Markup*, the diagram rule). Above that, a chip per import target (`→ hub`) carries the edges.
- A comment or arrow end then names `#n-…` (a box, or something inside one) or `#l-…` (a lane).

Arrow ends: `src/runtime/draw.ts`, `elementsIn` and `elementAt`; a comment names the nearest unique `id`: `src/runtime/dom.ts`, `selectorFor`.
