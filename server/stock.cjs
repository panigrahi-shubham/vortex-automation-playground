// SRS SEL-01: seller products can have one option (for example "Switch type") whose values carry their own
// price and stock. These helpers give the price and stock of a cart or order line either way.
const optionOf = (p, variant) => (p && p.options && variant && variant.option ? p.options.values.find(v => v.value === variant.option) : null);
const unitPrice = (p, variant) => { const o = optionOf(p, variant); return o ? o.price : p.price; };
const stockOf = (p, variant) => { const o = optionOf(p, variant); return o ? o.stock : p.stock; };
/** Adds delta (negative to take stock) to the product and, for an option value, to that value too. */
function adjustStock(p, variant, delta) {
  if (!p) return;
  const o = optionOf(p, variant);
  if (o) o.stock += delta;
  p.stock += delta;
}
module.exports = { optionOf, unitPrice, stockOf, adjustStock };
