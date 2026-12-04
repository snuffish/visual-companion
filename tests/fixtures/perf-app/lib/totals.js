/** Cents per region. */
export function totals(rows) {
  const out = {};
  for (const r of rows) out[r.region] = (out[r.region] ?? 0) + r.cents;
  return out;
}
