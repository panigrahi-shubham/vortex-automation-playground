// SRS TST-03 / TST-04 / ORD-01: per-user test controls for the legacy memory API.
// Signed-in callers act on their own data only, so parallel tests and other users are untouched.
// Like every /api/test route, these return 404 when the server runs in production (src/test-hooks/guard.js).
const { adjustStock } = require('./stock.cjs');

module.exports = function registerSrsTestRoutes(api, { db, auth, fail, FLOW, setStatus, placeOrder, cartView, lineId, COUPONS }) {
  const TEST_ADDRESS = { phone: '9876543210', line1: '1 Test Street', line2: '', city: 'Austin', country: 'US', state: 'Texas', zip: '73301' };

  // Move one of your orders to a later status, or to the next one when no status is given.
  api.post('/test/orders/:id/advance', auth, (req, res) => {
    const o = db.orders.find(x => x.id === req.params.id && x.username === req.user.username);
    if (!o) return fail(res, 404, 'Order not found');
    const from = FLOW.indexOf(o.status);
    if (from === -1) return fail(res, 409, `Order is ${o.status.toLowerCase()} and cannot move`);
    const target = (req.body || {}).status || FLOW[from + 1];
    const to = FLOW.indexOf(target);
    if (to === -1) return fail(res, 422, `Status must be one of: ${FLOW.join(', ')}`);
    if (to <= from) return fail(res, 409, `Order is already ${o.status}`);
    for (let i = from + 1; i <= to; i++) setStatus(o, FLOW[i]);
    res.json(o);
  });

  // Build test data in one call: cart lines, a coupon, and orders already placed in a given status.
  // Body: { cart: [{ productId, qty }], coupon: 'SAVE10', orders: [{ status: 'Shipped', items: [{ productId, qty }] }] }
  api.post('/test/seed', auth, (req, res) => {
    const { cart = [], coupon = null, orders = [] } = req.body || {};
    if (!Array.isArray(cart) || !Array.isArray(orders)) return fail(res, 422, 'cart and orders must be arrays');
    const user = req.user.username;
    const toLines = (list, label) => {
      const lines = [];
      for (const line of list) {
        const p = db.products.find(x => x.id === +line.productId);
        const qty = line.qty === undefined ? 1 : line.qty;
        if (!p) return { error: [404, `Product ${line.productId} not found`] };
        const max = Math.min(10, p.stock);
        if (!Number.isInteger(qty) || qty < 1 || qty > max) return { error: [422, `${label}: quantity for ${p.name} must be between 1 and ${max}`] };
        const variant = p.variants ? { size: p.variants.size[0], color: p.variants.color[0], ...(line.variant || {}) } : null;
        lines.push({ lineId: lineId(p.id, variant), productId: p.id, qty, variant });
      }
      return { lines };
    };
    const cartLines = toLines(cart, 'Cart');
    if (cartLines.error) return fail(res, ...cartLines.error);
    const code = coupon ? String(coupon).toUpperCase() : null;
    if (code && !COUPONS[code]) return fail(res, 404, 'Invalid coupon code');
    for (const spec of orders) if (spec.status && !FLOW.includes(spec.status)) return fail(res, 422, `Status must be one of: ${FLOW.join(', ')}`);

    const keepSaved = (db.carts[user] && db.carts[user].saved) || [];
    const created = [];
    for (const spec of orders) {
      const items = toLines(spec.items || [{ productId: 1, qty: 1 }], 'Order');
      if (items.error) return fail(res, ...items.error);
      db.carts[user] = { items: items.lines, coupon: null, shipping: 'standard', saved: keepSaved };
      const r = placeOrder(req, { fullName: req.user.name || user, ...TEST_ADDRESS }, '4242424242424242');
      if (r.error) return fail(res, ...r.error);
      for (let i = 1; i <= FLOW.indexOf(spec.status || 'Placed'); i++) setStatus(r.order, FLOW[i]);
      created.push(r.order);
    }
    db.carts[user] = { items: cartLines.lines, coupon: code, shipping: 'standard', saved: keepSaved };
    res.status(201).json({ cart: cartView(req), orders: created });
  });

  // SRS CART-02: pretend one of your cart lines was added at another price, so the cart shows a price-change notice.
  // Only your cart changes; the catalog price stays the same for everyone else.
  api.post('/test/cart/:lineId/reprice', auth, (req, res) => {
    const cart = db.carts[req.user.username];
    const line = cart && cart.items.find(i => i.lineId === req.params.lineId);
    if (!line) return fail(res, 404, 'Item not in cart');
    const oldPrice = Number((req.body || {}).oldPrice);
    if (!Number.isFinite(oldPrice) || oldPrice <= 0) return fail(res, 422, 'oldPrice must be a positive number');
    line.priceAtAdd = Math.round(oldPrice * 100) / 100;
    res.json(cartView(req));
  });

  // Clear the caller's cart, wishlist, orders, inbox messages, review votes and idempotency keys.
  api.post('/test/reset-me', auth, (req, res) => {
    const user = req.user.username;
    const email = String(req.user.email || '').toLowerCase();
    const mine = db.orders.filter(o => o.username === user);
    for (const o of mine) {
      if (['Cancelled', 'Delivered'].includes(o.status)) continue;
      for (const i of o.items) adjustStock(db.products.find(x => x.id === i.productId), i.variant, i.qty);
    }
    db.orders = db.orders.filter(o => o.username !== user);
    db.carts[user] = { items: [], coupon: null, shipping: 'standard', saved: [] };
    db.wishlists[user] = [];
    if (db.clocks) delete db.clocks[user];
    for (const s of Object.values(db.mockpaySessions)) if (s.username === user) { s.pending = null; delete db.mockpaySessions[s.id]; }
    delete db.disruptions[user]; delete db.loginFailures[user]; delete db.loginLocks[user];
    db.couponUses = Object.fromEntries(Object.entries(db.couponUses || {}).filter(([k]) => !k.startsWith(`${user}:`)));
    db.mailbox = db.mailbox.filter(m => m.to !== email);
    db.helpfulVotes = Object.fromEntries(Object.entries(db.helpfulVotes).filter(([k]) => !k.endsWith(`:${user}`)));
    db.idempotency = Object.fromEntries(Object.entries(db.idempotency).filter(([k]) => !k.startsWith(`${user}:`)));
    res.json({ ok: true, removed: { orders: mine.length } });
  });
};
