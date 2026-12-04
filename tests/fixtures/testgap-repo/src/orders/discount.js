export function percentOff(cents, pct) {
  return Math.round(cents * (1 - pct / 100));
}

export function bulkDiscount(qty) {
  if (qty >= 100) return 15;
  if (qty >= 10) return 5;
  return 0;
}
