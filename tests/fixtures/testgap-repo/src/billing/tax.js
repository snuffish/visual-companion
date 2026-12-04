const RATES = { se: 0.25, de: 0.19, us: 0 };

export function taxFor(netCents, region) {
  const rate = RATES[region];
  if (rate === undefined) throw new Error(`no tax rate for ${region}`);
  return Math.round(netCents * rate);
}

export function reverseCharge(netCents, buyer) {
  if (buyer.vatId && buyer.region !== "se") return 0;
  return taxFor(netCents, buyer.region);
}
