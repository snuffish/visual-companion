---
name: circuit
description: Review a KiCad schematic before ordering boards, in vc's pane - parts as boxes in lanes per sheet with their pins and nets, read from kicad-cli's netlist and ERC report, then one card per finding (ERC, a checklist of decoupling, pull-ups and floating pins, the user's comments and arrows) with the pins and nets it rests on, its evidence and the risk of ordering as is, marked Do, Change or Drop. Edits no design file and orders nothing; the agreed changes live in the record. Use for /vc:circuit, "review my schematic", "check this board before I order it", "is this circuit right?".
argument-hint: "[<sheet, .kicad_pro or .net file>]"
---

# /vc:circuit: review a schematic before ordering the board

The arguments name a sheet (`power`), a project (`board.kicad_pro`, when the repo has several) or a netlist file (`board.net`, exported from KiCad by hand). A sheet: map that sheet's parts, with the nets that leave it as chips. With none, map the whole board and say so in chat. Steps 2, 3 and 4 are screens (`../_shared/screens.md`, Opening).

This skill reads and proposes. It edits no `.kicad_sch`, `.kicad_pcb`, `.kicad_pro`, library or library table, and orders nothing. The only commands it runs are the reads in step 1 and these `kicad-cli` calls, each on a copy of the design inside a folder made by `mktemp -d`, with `--output` into that folder (kicad-cli writes `<project>.kicad_prl` beside the project it opens, even for a netlist, and without `--output` its report too): `kicad-cli version`, `kicad-cli sch export netlist`, `kicad-cli sch erc --format json --severity-all`, and `kicad-cli pcb drc --format json --severity-all --schematic-parity`. No other `kicad-cli` command: `sch upgrade` and `pcb upgrade` rewrite the design, and every `export` besides the netlist writes fabrication or drawing files. The changes the user agrees to live in the record only; making them in KiCad is the user's work.

## Every screen

- Follow `../_shared/screens.md`: the prefix is `circuit-<slug>-`, where `<slug>` is the project name, plus the sheet when there is one (`circuit-board-map.html`, `circuit-board-power-findings.html`).
- Ids, all slugs of the names (lowercase, anything but letters and digits as `-`):
  - `l-<sheet>` for a sheet's lane (`l-power`; `l-root` for the root sheet), as in `../_shared/graph.md`;
  - `n-<ref>` for a part's box (`U2` → `n-u2`) and `n-<ref>--<pin number>` for a pin's row (`n-u2--3`; two hyphens, so a pin row cannot clash with a part);
  - `net-<name>` for a net's chip, from the net name without its leading `/`, a `+` written `plus-` (`/SDA` → `net-sda`, `/power/EN` → `net-power-en`, `+3V3` → `net-plus-3v3`);
  - `f<k>` for a finding.
  Keep an id → part, pin and net list in your notes.
- A finding keeps its number between the findings screen, its versions and later runs: number them on the first findings screen, and give one found later the next free `f<k>`.

## The helper

`netlist.mjs` in this skill's folder turns kicad-cli's netlist into compact JSON. Run it with plain Node, as its own Bash call:

```bash
node <this skill's folder>/netlist.mjs <tmp>/board.net [--sheet <name>]
```

- Its stdout is `{tool, sheets, parts, nets}`. A part has `ref`, `value`, `footprint`, `lib`, `part`, `description`, `sheet`, `datasheet` (or `null`), and `pins`, each with `num`, `name`, `type` (`input`, `output`, `bidirectional`, `power_in`, `power_out`, `passive`, `open_collector`, `no_connect`, …) and `net`. A net has `name`, `scope` (`local` for a name starting `/`, else `global`), `unconnected`, and `nodes`.
- Power symbols (`#PWR…`, `#FLG…`) are not parts: their nets carry the symbol's name (`GND`, `+3V3`).
- With `--sheet`, only that sheet's parts are kept, and nodes on other sheets are marked `external`.
- Read part and pin facts from this JSON, not from the `.kicad_sch`: a schematic file holds no nets, only positions that KiCad joins.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `circuit`, slug `<slug>`, and `mcp__vc__why` on the schematic files step 1 finds. Findings the record lists as **Drop** stay out unless the user asks for them again; findings marked **Do** that the netlist now shows fixed are done: say so.
1. **Read.** A few Bash calls: reads of the repo, then kicad-cli on a copy in the temp folder, which is the only place anything is written.
   - Find the design: `git ls-files | rg '\.kicad_(pro|sch|pcb)$|\.net$'`. The root schematic is the `.kicad_sch` with the `.kicad_pro`'s name. With several projects and no argument, ask in chat which one, and wait.
   - `kicad-cli version`. When it runs, make `<tmp>` with `mktemp -d` and copy the project's KiCad files into `<tmp>/design`, keeping their folders (sub-sheets are found by relative path): `git -C <project dir> ls-files -co --exclude-standard | rg '\.kicad_(sch|pro|pcb|dru)$|(sym|fp)-lib-table$'`, then `tar -C <project dir> -cf <tmp>/design.tar <those files>` and `tar -C <tmp>/design -xf <tmp>/design.tar` (after `mkdir <tmp>/design`). Run the netlist and the ERC report on `<tmp>/design/<root>.kicad_sch`, and the DRC report on the copied `.kicad_pcb` when there is one, each with `--output <tmp>/…`. Then the helper on the netlist. Afterwards `git status --porcelain` must show nothing new: if it does, say which file kicad-cli wrote and where.
   - When the argument is a `.net` file, or kicad-cli is missing and the repo has a `.net`, use that file: say it may be older than the schematic, and that there is no ERC.
   - **When there is no KiCad project, say so in chat with the pattern you searched, and stop.** **When there is no kicad-cli and no `.net`, say how to get one and stop:** install KiCad (it ships `kicad-cli`), or export the netlist in KiCad's schematic editor (File → Export → Netlist, format KiCad) and run `/vc:circuit <file>.net`. Show no screen and save no record.
   - Sort the ERC violations. `lib_symbol_issues` and `footprint_link_issues` say this machine has no library table entry for a library the design names: one line in chat, no finding. `power_pin_not_driven` on a net with a regulator output or a connector feeding it usually means a missing `PWR_FLAG`: one finding for all of them, not one per pin. Every other violation is a finding candidate.
2. **Map** (`circuit-<slug>-map.html`).
   - A recommendation block: the two or three findings you would fix before ordering, and why (a floating enable pin keeps a regulator off; an I²C bus with no pull-ups never leaves low).
   - Lanes as in `../_shared/graph.md`, one per sheet; with only the root sheet, one per functional block you name from the parts and nets (power, MCU, sensors, connectors), and say in the lane how you grouped them. One box per part in its lane: the ref, value and footprint, then one row per pin (`n-<ref>--<num>`) with the pin number, name and type in words, and the net it is on. An unconnected pin's row says **not connected**; a `no_connect` pin's row says **NC (by design)**.
   - A strip of net chips above the lanes, one per net (`net-<name>`), power and ground nets first, each with its node count. A comment on a net goes on its chip.
   - Signal nets as lines between pin rows, as `../_shared/graph.md` draws edges, with 12 parts or fewer, in one SVG layer after the lanes. Power and ground nets never as lines: their name on the row is enough. Past 25 parts, keep those with the most pins on signal nets, and collapse the rest of each lane into one `+N more` box.
   - One line under the title: comment on a part, pin or net to question it; draw an arrow from one pin to another, or from a pin to a net chip, to propose a connection.
3. **Findings** (`circuit-<slug>-findings.html`). One card per finding, from four sources: the ERC violations left after step 1's sort, the checklist below, each comment that asks for a change, and each arrow. With no comments or arrows, the findings are the ERC and checklist ones.
   - Checklist, each worked out from the helper's JSON:
     - **Floating inputs.** An `unconnected` net whose node is an `input`, `power_in` or `bidirectional` pin (an enable, a reset, a chip select). A `no_connect` pin is not one.
     - **Decoupling.** Per power net and sheet, count the `power_in` pins of ICs (`U` refs) and the capacitors (`C` refs) between that net and ground. Fewer capacitors than IC power pins is a finding naming every such pin and every capacitor ("+3V3 on `mcu` feeds U2.1 and U3.1 and has C3"). The netlist has no placement, so it cannot say which IC a capacitor sits at: say so, and that the layout settles it.
     - **Pull-ups.** Each net named like an open-drain bus (`SDA`, `SCL`, or a name containing `INT`, `RST`, `RESET` or `ALERT`) or with an `open_collector` pin, with no resistor (an `R` ref) from it to a power net. A pin with an internal pull-up counts only when the datasheet says so, and you read it.
     - **Single-node nets.** A net with one node that is not `unconnected`: a label that reaches one pin, usually a typo in the label.
     - **Regulator load.** Only with the regulator's datasheet read this run: its rated output current against the parts it feeds. Without the datasheet, no finding.
     - **Board parity.** Each DRC `schematic_parity` violation, when there is a `.kicad_pcb`.
   - Read each arrow from its ends, by the id each `fromElement` and `toElement` starts with (an end on text inside a row reads `#n-u1--3 > span`): two pin rows (`#n-u1--3`, `#n-u1--1`) propose a wire between those pins; a pin row and `#net-<name>` propose connecting the pin to that net; a part box and a lane propose moving the part to that sheet. Name your reading on the card.
   - Item cards (`../_shared/cards.md`): prefix `f`, verdicts **Do**, **Change** and **Drop** (`f1-do`, `f1-change`, `f1-drop`), and the note field `f1-note` for what **Change** should be. Each card:
     - the finding in one line ("U1's EN pin is not connected, so the regulator may never turn on");
     - the pins and nets it rests on, as `ref.pin (name)` and net names (`U1.3 (EN)`, `unconnected-(U1-EN-Pad3)`), each also as its map id, so the user can find it;
     - the evidence, one of four tags, in words as well as colour: **ERC** (the violation type), **Netlist** (what the JSON shows), **Datasheet** (the URL from the part's `datasheet`, or one you fetched, and the section), or **Judgement** (your reading, with nothing that proves it);
     - the change in words, in the user's own parts and nets ("Tie U1.3 (EN) to +5V, or through 100k for a soft enable"), naming any part to add with its value and a footprint like the design's (`0603`);
     - the risk on four rows: **Spin** (would a board ordered as is be dead or wrong, and how), **Bodge** (can it be fixed by hand on a built board: a wire, a lifted pin, a part on top), **BOM** (parts added or changed), **Confidence** (the evidence tag, and what would raise it).
   - Recommend **Do** only for a finding with ERC, Netlist or Datasheet evidence and a fix that keeps the part choices; **Change** for a Judgement finding (the note says what to check first) or one whose fix should differ from what the user drew; **Drop** for an ERC violation that the design means (a pin left open on purpose).
4. **After** (`circuit-<slug>-map-v2.html`). The map with each **Do** change and each **Change** as its note asked, as a new version of the map screen: the same ids for what stays, new parts as dashed boxes with the next free ref of their kind (`R3`), new connections drawn on their pin rows, and what goes struck through. Wait for a plain send; a new comment or arrow on it goes back to step 3 for that finding.
5. **Record.** Save it with `mcp__vc__save_skill_record` (`../_shared/record.md`): skill `circuit`, slug `<slug>`. Besides the sections: the design files read, the `kicad-cli` version, the ERC counts by type (and which were setup noise), and per finding its id, verdict, note, evidence and the change in words. Save it again after the findings screen, so a run stopped part way leaves one.
   - Then say in chat which findings are **Do**, as a checklist to work through in KiCad, and that no design file changed: running ERC again after the edits shows which are done, and `/vc:circuit` on the same board picks the record up.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__why`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Decision records* (`src/server/agent/prompt.md`).
- Shared parts: `../_shared/screens.md`, `resume.md`, `graph.md`, `cards.md`, `record.md`.
- Arrow ends: the innermost element under the point, named by `selectorFor` from the nearest unique `id`, so a pin row's id names the pin (`src/runtime/draw.ts`, `elementsIn` and `elementAt`; `src/runtime/dom.ts`, `selectorFor`). An SVG edge layer before the boxes would take the ends: put it after them (`tests/runtime/draw.test.ts`, "arrow ends on a diagram" and "arrow ends on a schematic map").
- The helper: `netlist.mjs` in this folder; its tests are `tests/plugin/netlist.test.ts`; the board it is tested on is `tests/fixtures/circuit-repo/` (its `README.md` names the kicad-cli version that recorded it).
- kicad-cli: `sch export netlist` (default format `kicadsexpr`), `sch erc` and `pcb drc` (`--format json`, `--severity-all`; `pcb drc --schematic-parity`), and without `--output` each writes beside its input file (docs.kicad.org, KiCad Command-Line Interface). Recorded with kicad-cli 10.0.8: `sch export netlist` writes `<project>.kicad_prl` beside the project even with `--output`; the netlist's `libparts` carry pin names and types, `pinfunction` is `<name>_<number>`, an unconnected pin is its own net `unconnected-(<ref>-<pin name>-Pad<n>)`, power symbols are left out of `components`, and local label nets carry their sheet path (`/SDA`); the ERC JSON lists `sheets[].violations[]` with `type`, `severity` and `items[].description` (`Symbol U1 Pin 3 [EN, Input, Line]`).
