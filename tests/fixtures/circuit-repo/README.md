# circuit-repo fixture

A small KiCad 10 project used to test the `/vc:circuit` schematic review. It is a 3.3 V I2C sensor board in two sub-sheets: `power` (USB 5 V in, LDO to 3.3 V) and `mcu` (MCU, I2C sensor, reset pull-up, LED). Ten parts: J1, U1, C1, C2, U2, U3, C3, R1, R2, D1. Nets cross sheets only through power symbols. The symbols are hand-written (no libraries needed); every part is on the 1.27 mm grid.

`board.net` and `erc.json` were recorded with `kicad-cli 10.0.8`.

## Regenerate

Write to a temp dir, then normalise so no machine data is committed:

```
tmp=$(mktemp -d)
kicad-cli sch export netlist --output $tmp/board.net $PWD/tests/fixtures/circuit-repo/board.kicad_sch
kicad-cli sch erc --format json --severity-all --output $tmp/erc.json $PWD/tests/fixtures/circuit-repo/board.kicad_sch
sed -E -e '4s|\(source "[^"]*"\)|(source "board.kicad_sch")|' \
  -e '5s|\(date "[^"]*"\)|(date "2026-12-14T00:00:00")|' \
  -e '/\(name "Sheetfile"\)/{n;s|\(value "[^"]*/([^"/]*)"\)|(value "\1")|}' \
  $tmp/board.net > tests/fixtures/circuit-repo/board.net
jq --indent 2 '.date="2026-12-14T00:00:00" | .source="board.kicad_sch"' $tmp/erc.json > tests/fixtures/circuit-repo/erc.json
rm tests/fixtures/circuit-repo/board.kicad_prl
```

kicad-cli writes `board.kicad_prl` beside the project on every run, so delete it afterwards (the skill avoids it by running kicad-cli on a copy).

## Planted faults

1. U1 (LDO) pin 3 `EN` is left unconnected; it should tie to VIN. ERC reports `pin_not_connected` and `pin_not_driven`.
2. U2 (MCU) has no decoupling capacitor of its own: +3V3 on the `mcu` sheet feeds two IC power pins (U2.1, U3.1) with one capacitor (C3). ERC does not see this.
3. SDA and SCL have no pull-up resistors. ERC does not see this.

The `lib_symbol_issues` and `footprint_link_issues` warnings are setup noise (no library tables on the recording machine). U1 pin 4 is a `no_connect` pin and is not flagged.
