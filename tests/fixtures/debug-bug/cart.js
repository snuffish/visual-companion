// The /vc:debug fixture: an off-by-one bug. total() leaves out the last item.
export function total(items) {
  let sum = 0;
  for (let i = 0; i < items.length - 1; i++) sum += items[i].price * items[i].qty;
  return sum;
}
