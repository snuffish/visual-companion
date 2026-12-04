// tiny-orders-api: plain Node http, in-memory orders. PORT=0 picks a free port; the first line
// printed is the URL it listens on.
import { createServer } from "node:http";

const orders = [
  { id: "o1", customer: "Ada", totalCents: 1200, status: "paid" },
  { id: "o2", customer: "Grace", totalCents: 450, status: "open" },
  { id: "o3", customer: "Linus", totalCents: 9900, status: "shipped" },
];
const PRICES = { tea: 300, cake: 450, mug: 900 };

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

export const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/orders") return send(res, 200, orders);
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
