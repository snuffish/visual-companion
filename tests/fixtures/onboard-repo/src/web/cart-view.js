import { formatCents, lineTotal } from "../shared/price.js";

/** One row per item, then the total; the layout is decision 0001. */
export function cartView(cart) {
  const rows = cart.items.map((i) => `<li>${i.sku} × ${i.qty} <b>${formatCents(lineTotal(i))}</b></li>`);
  return `<ul class="cart">${rows.join("")}</ul><p class="total">${formatCents(cart.totalCents)}</p>`;
}
