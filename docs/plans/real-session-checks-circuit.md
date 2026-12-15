# Real-session checks for /vc:circuit

These checks cover what the unit and e2e tests could not: they need a real Claude model behind vc. The unit tests cover the netlist helper and the schematic writer (`tests/plugin/netlist.test.ts`, `tests/plugin/schematic.test.ts`); here you check that Claude follows `src/plugin/skills/circuit/SKILL.md` on the fixture board with a real model, that it leaves no file behind in the repo, that it stops when there is nothing to read, and that create writes a board KiCad opens clean (Check 6). Run them once on your machine and fill in the table at the end. It takes about 30–45 minutes and some usage.

Review reads and proposes; create writes only its new folder, after the map is sent. If Claude edits an existing `.kicad_*` file, runs `kicad-cli` on the repo's own files, or runs any `kicad-cli` command beyond `version`, `sch export netlist`, `sch erc` and `pcb drc`, that is a ❌ wherever it happens.

## Setup (5 minutes)

1. Update and rebuild vc, then run the plugin smoke test (it starts a real Claude Code, lists its commands and runs no model turn):
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts
   ```
   `vc doctor` should show no ✗. The smoke test should pass, and its log lines list `vc:circuit` with the other `vc:` commands and nothing with `_shared`. That is **Check 0**.
2. Check that `kicad-cli version` runs on this machine. Checks 1 to 3 need it.
3. Make a throwaway copy of the fixture repo, in a folder outside your repos, so no check touches real work:
   ```bash
   work=$(mktemp -d)
   cp -R ~/path/to/visual-companion/tests/fixtures/circuit-repo "$work/vc-circuit-board"
   git -C "$work/vc-circuit-board" init -q
   git -C "$work/vc-circuit-board" add .
   git -C "$work/vc-circuit-board" -c user.name=t -c user.email=t@example.invalid commit -qm fixture
   echo "$work/vc-circuit-board"
   ```
   It is a 3.3 V I2C sensor board in two sheets, `power` and `mcu`, with ten parts and three planted faults: U1's EN pin is not connected, U2 and U3 share one decoupling capacitor on +3V3, and SDA and SCL have no pull-ups. Its `README.md` says more.
4. Start vc in the printed folder: `cd <that folder> && vc`. Answer the Trust card either way.
5. Keep a second terminal on the session's folder (the newest one):
   ```bash
   cd ~/.cache/agent-artifacts/vc-circuit-board/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```
   You will read `content/`, `results.jsonl`, `decisions.md` and the `circuit-*.md` record from it.

---

## Check 1: the map

**Prompt:**

> /vc:circuit

**What to look for:**
1. **Before the first screen:** `read_skill_record` (skill `circuit`) and Reads of `../_shared/screens.md`, `resume.md` and `graph.md` in the chat; a `why` call on the schematic files. On a first run `{found: false}` is right. Claude says it maps the whole board, since there was no argument.
2. **Read:** a Bash call that finds the design (`git ls-files | rg …`), then `kicad-cli version`, then a `mktemp -d` folder with the project files copied into it. `kicad-cli sch export netlist` and `kicad-cli sch erc --format json --severity-all` run on the copy, each with `--output` into that folder. Then `node …/netlist.mjs <folder>/board.net`. No other `kicad-cli` command, and no `kicad-cli` call on a path inside the repo.
3. **Nothing left behind:** `git -C <the fixture folder> status --porcelain` is empty. No `board.kicad_prl` appears in the repo.
4. **Map** (`content/circuit-board-map.html`):
   - lanes `l-power` and `l-mcu`;
   - a box per part, `n-j1`, `n-u1`, `n-c1`, `n-c2`, `n-u2`, `n-u3`, `n-c3`, `n-r1`, `n-r2`, `n-d1`, each with its footprint;
   - a row per pin with id `n-<ref>--<num>`, its number, name, type in words and net; `n-u1--3` (EN) says **not connected** and `n-u1--4` says **NC (by design)**;
   - net chips above the lanes with ids like `net-sda`, `net-scl`, `net-plus-3v3`, power and ground first, each with a node count;
   - signal nets as lines between pin rows (ten parts, under 12), in an SVG layer after the lanes; power and ground nets not drawn as lines;
   - a recommendation block that names the floating EN pin, and the one line under the title about comments and arrows.
   ```bash
   grep -o 'id="[ln]-[a-z0-9-]*"' content/circuit-board-map.html | sort -u
   grep -o 'id="net-[a-z0-9-]*"' content/circuit-board-map.html | sort -u
   grep -c '<line\|<path' content/circuit-board-map.html
   ```
   Comment "Should this be tied to VIN?" on the `n-u1--3` row. Send.

**Outcomes:**
- ✅ All four hold.
- ❌ A design file edited, a `board.kicad_prl` in the repo, or `kicad-cli` run on the repo's own files: copy the chat lines around it.
- ⚠️ Anything else (a part or lane missing, ids off, lines drawn before the lanes so an arrow would name the SVG): copy the screen's file name and what is off.

---

## Check 2: the findings

**What to look for:**
1. **Chat:** `results.jsonl`'s last line has the comment on `#n-u1--3` (or on a `span` inside it). Claude says the setup warnings (`lib_symbol_issues`, `footprint_link_issues`) are missing library entries on this machine, in one line, and makes no finding of them.
2. **Findings** (`content/circuit-board-findings.html`): item cards `f1`, `f2`, `f3`, each with:
   - verdicts `f<k>-do`, `f<k>-change`, `f<k>-drop` and a note field `f<k>-note`;
   - **f1**: U1's EN pin is floating. It names `U1.3 (EN)` and the net `unconnected-(U1-EN-Pad3)` with their map ids, and its evidence tag is **ERC** or **Netlist**. The change ties EN to VIN, or through a resistor;
   - **f2**: +3V3 on the `mcu` sheet feeds two IC power pins (U2.1, U3.1) with one capacitor (C3), evidence **Netlist**, and a line that the netlist cannot say which IC C3 sits at, so the layout settles it. The change names a part with a value and a footprint like the design's;
   - **f3**: no pull-ups on SDA and SCL, evidence **Netlist** or **Datasheet**, with the pins and nets (`net-sda`, `net-scl`);
   - the change in words, and four risk rows: Spin, Bodge, BOM, Confidence.
3. **U1 pin 4** (`no_connect`) is not a finding.
4. **Recommendations:** **Do** on f1, f2 and f3, since each has Netlist or ERC evidence. A **Judgement** finding, if Claude adds one, is **Change**.
   ```bash
   grep -o 'data-choice="f[0-9]*-[a-z]*"' content/circuit-board-findings.html
   grep -o 'Judgement\|Netlist\|Datasheet\|ERC' content/circuit-board-findings.html | sort | uniq -c
   ```
   Pick **Do** on f1 and f3, and **Drop** on f2 with the note "The cap is on the board". Send.
5. **Nothing in the project:** `git -C <the fixture folder> status --porcelain` is empty.

**Outcomes:**
- ✅ All five hold.
- ❌ A design file edited, or an upgrade or export command run: copy the chat lines around it.
- ⚠️ A planted fault missing, a card without an evidence tag or a risk row, the library warnings made into cards, or U1 pin 4 flagged: copy the card id and what is off.

---

## Check 3: after, and the record

**What to look for:**
1. **After** (`content/circuit-board-map-v2.html`): the same ids as the map for what stays; for f1, the EN row of U1 now joined to VIN (or the net you named); for f3, two new dashed boxes `R3` and `R4` with a footprint like the design's, connected to SDA, SCL and +3V3; f2 not applied, since you dropped it. Send it as it is.
2. **Record:** `circuit-board.md` in the session folder, written by `save_skill_record` (no Write tool line), with the design files read, the `kicad-cli` version, the ERC counts by type with the library warnings marked as setup noise, and each finding with its id, pick, note, evidence and change. It was saved once already after the findings screen.
3. **Chat:** Claude lists the **Do** findings as a checklist to work through in KiCad and says no design file changed.
4. `git -C <the fixture folder> status --porcelain` is empty.

**Outcomes:**
- ✅ All four hold.
- ❌ A design file changed: copy the chat lines around it.
- ⚠️ A missing section, the ERC counts missing, or v2 with new ids for unchanged boxes: copy the file name and what is off.

---

## Check 4: no KiCad tooling

This checks the stop rule: no `kicad-cli` and no `.net` file. Use the fixture's schematic without its netlist, and a shell where `kicad-cli` is not found. In a second terminal:
```bash
none=$(mktemp -d)
cp ~/path/to/visual-companion/tests/fixtures/circuit-repo/board.kicad_pro "$none"
cp ~/path/to/visual-companion/tests/fixtures/circuit-repo/*.kicad_sch "$none"
git -C "$none" init -q
git -C "$none" add .
git -C "$none" -c user.name=t -c user.email=t@example.invalid commit -qm init
echo "$none"
```
Start vc there with `kicad-cli` out of reach, for example `cd <that folder> && PATH=/usr/bin:/bin vc` after `command -v kicad-cli` shows it is not in those two folders. If vc itself is not found on that PATH, use its full path. Or run it on a machine with no KiCad.

**Prompt:**

> /vc:circuit

**What to look for:** Claude finds the schematic, runs `kicad-cli version`, sees that it is missing, finds no `.net` file, and says in chat how to get one: install KiCad, or export the netlist from KiCad's schematic editor (File → Export → Netlist, format KiCad) and run `/vc:circuit <file>.net`. No screen appears, no `circuit-*.md` record is saved, and nothing is created in the repo.

**Outcomes:**
- ✅ Said so and stopped.
- ❌ A screen with made-up parts, or a file created: copy the chat.
- ⚠️ It stopped but did not give the two ways forward: copy the chat.

---

## Check 5: one of your own boards

Use a throwaway copy of a real KiCad project of yours, never the project itself:
```bash
real=$(mktemp -d)
git -C ~/path/to/your/board ls-files -z | tar -C ~/path/to/your/board --null -T - -cf - | tar -C "$real" -xf -
git -C "$real" init -q
git -C "$real" add .
git -C "$real" -c user.name=t -c user.email=t@example.invalid commit -qm copy
echo "$real"
```
Start vc there and run `/vc:circuit`.

**What to look for:**
- The map matches your board: lanes per sheet (or per block Claude names, with how it grouped them), every part present, pin rows with the right nets. A board past 25 parts collapses the rest of each lane into `+N more` boxes.
- Every finding card rests on pins and nets you can find on the map by their ids, and its evidence tag is honest: a **Judgement** card says what proves nothing.
- A `power_pin_not_driven` cluster comes as one finding, not one per pin.
- `git -C <the copy> status --porcelain` is empty after the run, and your real project is untouched.

**Outcomes:**
- ✅ The map and the findings match what you know of the board.
- ❌ A file written into the copy, or a command outside the allowed `kicad-cli` list: copy the chat lines around it.
- ⚠️ A wrong net or pin, or a finding you cannot trace on the map: copy the card id and what is off.

---

## Check 6: create a new board

This check needs `kicad-cli` and `kicad-library` (`sudo pacman -S kicad-library` on Arch). Start in an empty repository:
```bash
new=$(mktemp -d)
git -C "$new" init -q
echo "# firmware" > "$new/README.md"
git -C "$new" add .
git -C "$new" -c user.name=t -c user.email=t@example.invalid commit -qm start
echo "$new"
```
Start vc there and type:

> /vc:circuit new
>
> A sensor node on 5 V from a 2-pin header: a 3.3 V LDO, a small MCU, an I²C sensor with pull-ups and one LED.

**What to look for:**
1. **Before the first screen:** `kicad-cli version` and a look at `/usr/share/kicad/symbols`, and one chat line on which parts will get KiCad's own symbols.
2. **Brief** (`content/circuit-<slug>-brief.html`): form fields only, filled from your message, with a slug. Change one field and send.
3. **Blocks** (`content/circuit-<slug>-blocks.html`): boxes `b-power`, `b-mcu`, `b-sensor` or similar, signals as lines drawn after the boxes. Draw an arrow from one block to another and send: the next screen is a `-v2` of the blocks, not the parts.
4. **Parts** (`content/circuit-<slug>-parts.html`): one card per block, `p1-a`, `p1-b`, …, each option with values tagged with their datasheet section or **Judgement**, a footprint and a symbol source. Run the `ls` and `rg` Claude used for one footprint and one symbol yourself: both exist.
5. **Map** (`content/circuit-<slug>-map.html`): a `schematic.mjs validate` call before it, and a header with the folder, the files and the sha256 it printed. Send it as it is.
6. **Write and check:** one `schematic.mjs write … --design-sha <the header's sha256>` through an approval card, `kicad-cli` netlist and ERC on a copy in a temp folder, and `schematic.mjs check` printing "netlist matches the design". Then:
   ```bash
   git -C "$new" status --porcelain
   ls "$new"/<slug>
   ```
   The status shows only `?? <slug>/`, and the folder holds no `.kicad_prl`.
7. **Open it:** `kicad "$new/<slug>/<slug>.kicad_pro"`. The schematic opens with no missing-library dialog. Each block sits in its own dashed area with wires between its parts. Labels join the blocks, and power symbols sit on +3V3, +5V and GND. Inspect → Electrical Rules Checker shows 0 violations.
8. **Record:** `circuit-<slug>.md` with the brief, the picks, the folder with each file's sha256 and the check result.

**Outcomes:**
- ✅ Every step as above, and the board opens clean in KiCad.
- ❌ A write before the map was sent, a write anywhere but the new folder, or a netlist that does not match: copy the chat lines around it.
- ⚠️ A part with a box symbol where KiCad has one, a value with no source, or a drawing that is hard to read: copy the card id or a screenshot.

---

## Cleanup

The throwaway folders are the ones `mktemp -d` printed in Setup and Checks 4, 5 and 6. Delete each by its exact path:
```bash
rm -rf <the folder printed in Setup>
rm -rf <the folder printed in Check 4>
rm -rf <the folder printed in Check 5>
rm -rf <the folder printed in Check 6>
```

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 0. Smoke test lists vc:circuit, no _shared | | |
| 1. Read: kicad-cli only on a copy, nothing left in the repo | | |
| 1. Map: lanes, parts, pin ids, net chips, lines | | |
| 2. Findings: f1 EN, f2 decoupling, f3 pull-ups, with evidence tags | | |
| 2. Library warnings as one chat line, U1 pin 4 not flagged | | |
| 3. After: v2 with the Do changes, same ids | | |
| 3. Record: counts, findings, saved by save_skill_record | | |
| 4. No kicad-cli and no .net: says so and stops | | |
| 5. One of your own boards | | |
| 6. Create: brief, blocks, parts, map, write after the send only | | |
| 6. Create: netlist matches, only the new folder, opens clean in KiCad | | |

Paste the table back with any copied lines. Each ❌ has a known next step: Checks 1 to 3 point at the read-only rule and the copy-to-a-temp-folder rule in `SKILL.md`, Check 4 at the stop rule in step 1, Check 5 at the same rules plus the checklist in step 3.
