import { createServer } from "node:http";
import { cartRoute } from "./routes.js";
import { formatCents } from "../shared/price.js";

const cart = { items: [{ sku: "mug", priceCents: 1200, qty: 2 }] };

createServer((req, res) => {
  const { status, body } = cartRoute(cart);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ ...body, total: formatCents(body.totalCents) }));
}).listen(3000);
