# circuit-new fixture

The board `/vc:circuit` writes in create mode, used by `tests/plugin/schematic.test.ts` and the `circuit-new` e2e. It is the `circuit-repo` sensor board with its planted faults fixed: EN tied to +5V, a 100 nF capacitor per IC, 4.7k pull-ups on SDA and SCL. Three blocks (Power, MCU, Sensor), 13 parts.

- `design.json`: the agreed design, as the map screen shows it.
- `symbols/`: hand-written test libraries, no KiCad library text.
  - `Test.kicad_sym`: R, C, LED, Conn_2; `LDO33` extends `LDO_Mid` extends `LDO_Base`, listed child first as KiCad's own files do.
  - `LDO_Base` has a hidden passive pin 6 stacked on VOUT (pin 5).
  - `Dual` (two units) and `HidPwr` (a hidden `power_in` pin) exist only for the refusal tests.
  - `power.kicad_sym`: +3V3, +5V, GND, PWR_FLAG.
- `footprints/Test.pretty/`: minimal footprints, so the footprint check and ERC find them.
- `expected/`: `schematic.mjs write` output for `design.json` with these libraries.
- `recorded/`: `kicad-cli` netlist and ERC of `expected/`, normalised (no paths, fixed date); `sch.sha256` is the schematic they were made from; `kicad-cli-version` names the recording version.
- `design-real.json`: the same board on KiCad's own libraries (Device, Regulator_Linear, Connector_Generic, power), for the "(needs kicad-library)" test.

## Regenerate

From the repository root, with kicad-cli 10 installed:

```
bash tests/fixtures/circuit-new/record.sh
```

It writes the board into a temp folder, copies it to `expected/`, runs kicad-cli there with `KICAD10_SYMBOL_DIR` and `KICAD10_FOOTPRINT_DIR` pointed at this fixture, and normalises the netlist and ERC into `recorded/`. The written `sym-lib-table` and `fp-lib-table` name libraries through those two variables, so the same files load KiCad's own libraries on a normal install.
