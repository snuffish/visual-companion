# Graph

Covers: how a skill finds the files under an area and the imports between them, for a map of lanes and boxes or a ranking by dependents. A skill that points here names its area and what it uses the edges for.

Run the commands in one or two Bash calls, since each call may show the user an approval card. They only read.

- When a `.codegraph/` folder sits at or above the working directory, call that folder `<root>` (it can sit above the repo). Run `codegraph status <root>` first, and say so when the index is older than HEAD. Then `codegraph files --json --format flat -p <root> --filter <area>` lists the files (`[{path, language, nodeCount, size}]`), and `codegraph callees --json -p <root> -f <file> <symbol>` gives a top export's callees (`callees[].filePath`). `--filter` and the paths in the JSON are relative to `<root>`, not to the working directory.
- With no index, list the files (`git ls-files <area>`) and take the edges from relative imports: `rg -o --no-heading -r '$1' "from [\"'](\.[^\"']+)[\"']" <area>` prints `file:import` per line, multi-line imports included.
- When neither gives edges (another language, no index), use the files alone and say the edges are missing.

A file's dependents are the files whose edges end in it. With an index, `codegraph node -p <root> -f <file> --symbols-only` gives their count and names the first eight. For every file, or with no index, search import lines for the file's base name: `rg -l "from [\"'].*/<base>(\.js)?[\"']" <src>`.

## Lanes and boxes

When the skill draws the graph as a map:

- One lane per folder one level under the area: `<section id="l-…">` with the folder name. One box per file in its lane: `<div id="n-…">`, unless the skill names its own box id. Keep an id → path list in your notes.
- Follow the diagram rule in *Markup*. A comment or arrow end then names `#n-…` (a box, or something inside one) or `#l-…` (a lane).
- At most 25 boxes. Past that, keep the files that matter most to the skill and collapse the rest of each lane into one `+N more` box with its own id.
- Draw edges as lines only with 12 boxes or fewer, in one SVG layer (*Markup*). Above that, chips in the boxes carry the edges (`→ hub`).
