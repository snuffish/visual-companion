// Prices are whole cents; every total goes through lineTotal so rounding happens in one place.
export function lineTotal(item) {
  return item.priceCents * item.qty;
}

export function cartTotal(items) {
  return items.reduce((sum, item) => sum + lineTotal(item), 0);
}

export function formatCents(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}
