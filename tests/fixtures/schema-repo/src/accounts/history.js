import { db } from "../db.js";

export const ordersOf = (userId) => db.order.findMany({ where: { userId }, include: { items: true }, orderBy: { createdAt: "desc" } });
