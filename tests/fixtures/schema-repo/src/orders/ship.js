export function shippingLabel(order) {
  return [order.shippingStreet, `${order.shippingZip} ${order.shippingCity}`].join("\n");
}
