// A sales report that is slow on purpose: sortRows builds a string key on every comparison.
import { totals } from "./lib/totals.js";

/** A sort key, rebuilt on every call: the slow part. */
export function slowKey(row) {
  let key = "";
  for (let i = 0; i < 120; i++) key += String((row.id * 31 + i) % 97).padStart(2, "0");
  return key;
}

export function sortRows(rows) {
  return rows.slice().sort((a, b) => slowKey(a).localeCompare(slowKey(b)));
}

export function formatRow(row) {
  return `${row.id}\t${row.region}\t${(row.cents / 100).toFixed(2)}`;
}

const regions = ["north", "south", "east", "west"];
const rows = Array.from({ length: 4000 }, (_, i) => ({ id: (i * 7919) % 4001, region: regions[i % 4], cents: (i * 1237) % 50000 }));
const sorted = sortRows(rows);
const lines = sorted.map(formatRow);
console.log(lines.length, totals(rows));
