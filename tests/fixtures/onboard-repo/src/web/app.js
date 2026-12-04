import { cartView } from "./cart-view.js";

export async function showCart(root) {
  const cart = await (await fetch("/cart")).json();
  root.innerHTML = cartView(cart);
}
