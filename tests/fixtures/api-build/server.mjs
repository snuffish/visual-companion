// The build /vc:api's e2e copies over tests/fixtures/api-app/src/server.mjs, as Claude would write it
// after the contract: GET /orders pages with a cursor; POST /orders keeps its 400 { error }. It has one
// slip on purpose, so the check board shows a ✗: `limit` is capped at 100, where the contract says 50.
import { createServer } from "node:http";

const orders = [
  { id: "o1", customer: "Ada", totalCents: 1200, status: "paid" },
  { id: "o2", customer: "Grace", totalCents: 450, status: "open" },
  { id: "o3", customer: "Linus", totalCents: 9900, status: "shipped" },
];
const PRICES = { tea: 300, cake: 450, mug: 900 };
const MAX_LIMIT = 100;

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return null;
  }
}

/** One page of orders after `cursor` (an order id), at most `limit`; `next` is the cursor for the page after. */
function page(url) {
  const limit = Number(url.searchParams.get("limit") ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return null;
  const cursor = url.searchParams.get("cursor");
  const start = cursor === null ? 0 : orders.findIndex((o) => o.id === cursor) + 1;
  if (start === 0 && cursor !== null) return null;
  const items = orders.slice(start, start + limit);
  const next = start + limit < orders.length ? items[items.length - 1].id : null;
  return { items, next };
}

export const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/orders") {
    const p = page(url);
    return p ? send(res, 200, p) : send(res, 400, { error: "limit must be 1 to 50, cursor an order id" });
  }
  const one = /^\/orders\/([\w-]+)$/.exec(url.pathname);
  if (req.method === "GET" && one) {
    const order = orders.find((o) => o.id === one[1]);
    return order ? send(res, 200, order) : send(res, 404, { error: "no such order" });
  }
  if (req.method === "POST" && url.pathname === "/orders") {
    const body = await readJson(req);
    if (!body || typeof body.customer !== "string" || !Array.isArray(body.items) || body.items.length === 0) return send(res, 400, { error: "customer and items are required" });
    const totalCents = body.items.reduce((sum, i) => sum + (PRICES[i.sku] ?? 0) * (i.qty ?? 1), 0);
    const order = { id: `o${orders.length + 1}`, customer: body.customer, totalCents, status: "open" };
    orders.push(order);
    return send(res, 201, order);
  }
  send(res, 404, { error: "not found" });
});

server.listen(Number(process.env.PORT ?? 3000), "127.0.0.1", () => {
  console.log(`listening on http://127.0.0.1:${server.address().port}`);
});
