import { taxFor } from "./tax.js";
import { money } from "./format.js";

export function invoiceTotal(lines, region) {
  let net = 0;
  for (const l of lines) net += l.priceCents * l.qty;
  return net + taxFor(net, region);
}

export function applyDiscount(totalCents, code) {
  if (!code) return totalCents;
  if (code.startsWith("PCT")) return Math.round(totalCents * (1 - Number(code.slice(3)) / 100));
  if (code.startsWith("OFF")) return Math.max(0, totalCents - Number(code.slice(3)));
  throw new Error(`unknown discount ${code}`);
}

export function creditNote(invoice, reason) {
  if (invoice.paid) return { ...invoice, totalCents: -invoice.totalCents, reason };
  return { ...invoice, totalCents: 0, reason, voided: true };
}

export function renderInvoice(lines, region) {
  const rows = lines.map((l) => `${l.name} ${money(l.priceCents * l.qty)}`);
  return [...rows, `Total ${money(invoiceTotal(lines, region))}`].join("\n");
}
