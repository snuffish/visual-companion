#!/usr/bin/env bash
# Regenerates expected/ and recorded/ for the circuit-new fixture. Needs node and kicad-cli 10.
# Run from the repository root: bash tests/fixtures/circuit-new/record.sh
set -euo pipefail
fx=$PWD/tests/fixtures/circuit-new
gen=$PWD/src/plugin/skills/circuit/schematic.mjs
sha=$(sha256sum "$fx/design.json" | cut -d' ' -f1)
export KICAD_SYMBOL_DIR=$fx/symbols KICAD_FOOTPRINT_DIR=$fx/footprints
export KICAD10_SYMBOL_DIR=$fx/symbols KICAD10_FOOTPRINT_DIR=$fx/footprints

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/out"
(cd "$tmp/out" && node "$gen" write "$fx/design.json" board --design-sha "$sha" >/dev/null)
rm -rf "$fx/expected"
cp -r "$tmp/out/board" "$fx/expected"

kicad-cli sch export netlist --output "$tmp/board.net" "$tmp/out/board/sensor-node.kicad_sch" >/dev/null
kicad-cli sch erc --format json --severity-all --output "$tmp/erc.json" "$tmp/out/board/sensor-node.kicad_sch" >/dev/null
mkdir -p "$fx/recorded"
sed -E -e 's|\(source "[^"]*"\)|(source "sensor-node.kicad_sch")|' \
  -e 's|\(date "[^"]*"\)|(date "2026-12-15T00:00:00")|' \
  -e 's|\(value "[^"]*/([^"/]*\.kicad_sch)"\)|(value "\1")|' \
  "$tmp/board.net" > "$fx/recorded/board.net"
jq --indent 2 '.date="2026-12-15T00:00:00" | .source="sensor-node.kicad_sch"' "$tmp/erc.json" > "$fx/recorded/erc.json"
sha256sum "$fx/expected/sensor-node.kicad_sch" | cut -d' ' -f1 > "$fx/recorded/sch.sha256"
kicad-cli version > "$fx/recorded/kicad-cli-version"
echo "recorded with kicad-cli $(cat "$fx/recorded/kicad-cli-version")"
