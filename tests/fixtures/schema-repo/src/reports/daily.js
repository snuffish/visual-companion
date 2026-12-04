import { db } from "../db.js";

export const lastWeek = () =>
  db.$queryRaw`SELECT day, order_count, revenue_cents, refund_cents FROM reporting.daily_sales ORDER BY day DESC LIMIT 7`;
