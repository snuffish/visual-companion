// The web client's calls to the orders API.
export async function listOrders(base) {
  const res = await fetch(`${base}/orders`);
  return res.json(); // an array of orders
}

export async function createOrder(base, customer, items) {
  const res = await fetch(`${base}/orders`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customer, items }) });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error); // the mobile app shows this string as is
  return body;
}
