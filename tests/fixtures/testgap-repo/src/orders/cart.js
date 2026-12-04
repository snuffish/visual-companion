// Cart totals in whole cents.
export function total(items) {
  return items.reduce((sum, i) => sum + i.priceCents * i.qty, 0);
}

export function applyCoupon(totalCents, coupon) {
  if (coupon.kind === "percent") return Math.round(totalCents * (1 - coupon.value / 100));
  const off = totalCents - coupon.value;
  return off < 0 ? 0 : off;
}

export function removeItem(items, sku) {
  return items.filter((i) => i.sku !== sku);
}
