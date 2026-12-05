import { db } from "../db.js";

export async function createOrder(userId, cart, address) {
  return db.order.create({
    data: {
      userId,
      totalCents: cart.totalCents,
      shippingStreet: address.street,
      shippingCity: address.city,
      shippingZip: address.zip,
      items: { create: cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity, priceCents: i.priceCents })) },
    },
  });
}
