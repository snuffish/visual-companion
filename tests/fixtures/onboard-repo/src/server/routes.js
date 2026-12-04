import { cartTotal } from "../shared/price.js";

/** GET /cart: the cart and its total, in cents. */
export function cartRoute(cart) {
  return { status: 200, body: { items: cart.items, totalCents: cartTotal(cart.items) } };
}
