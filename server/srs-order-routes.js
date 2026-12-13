// SRS ORD-02 / ORD-03 / ORD-04 / TST-05: parcel tracking, cancelling part of an order, returns and refunds,
// and a controllable clock for tests. Legacy memory API only; status names stay Placed/Processing/Shipped/Delivered/Cancelled.
const RETURN_DAYS = 30;
const DAY = 24 * 3600e3;
const CARRIERS = ['Vortex Logistics', 'Northline Express', 'Parcelwing'];
const RETURN_REASONS = ['Changed my mind', 'Arrived damaged', 'Wrong item sent', 'Does not fit', 'Not as described'];
const RETURN_FLOW = ['Requested', 'Approved', 'Refunded'];
const r2 = n => Math.round(n * 100) / 100;

const { adjustStock } = require('./stock.cjs');

module.exports = function registerOrderRoutes(api, { db, auth, admin, fail, sendMail, emit, productionLocked, bug }) {
  /* ---------- TST-05: the clock ---------- */
  // Order of precedence: the x-vortex-clock header, then the caller's own test clock, then real time.
  // Both are ignored in production. The clock affects return windows and the tracking timeline.
  const userClock = user => (db.clocks || {})[user];
  function nowOf(req) {
    if (productionLocked()) return Date.now();
    const h = req.get('x-vortex-clock');
    if (h && !Number.isNaN(Date.parse(h))) return Date.parse(h);
    const c = req.user && userClock(req.user.username);
    return c !== undefined ? Date.now() + c : Date.now();
  }
  api.get('/test/clock', auth, (req, res) => res.json({ now: new Date(nowOf(req)).toISOString(), offsetMs: userClock(req.user.username) || 0, source: req.get('x-vortex-clock') ? 'header' : userClock(req.user.username) !== undefined ? 'user' : 'real' }));
  api.post('/test/clock', auth, (req, res) => {
    const { now, advanceDays } = req.body || {};
    db.clocks = db.clocks || {};
    if (advanceDays !== undefined) {
      if (!Number.isFinite(+advanceDays)) return fail(res, 422, 'advanceDays must be a number');
      db.clocks[req.user.username] = (userClock(req.user.username) || 0) + +advanceDays * DAY;
    } else if (now !== undefined) {
      if (Number.isNaN(Date.parse(now))) return fail(res, 422, 'now must be an ISO date');
      db.clocks[req.user.username] = Date.parse(now) - Date.now();
    } else return fail(res, 422, 'Send now (ISO date) or advanceDays');
    res.json({ now: new Date(nowOf(req)).toISOString() });
  });
  api.delete('/test/clock', auth, (req, res) => { if (db.clocks) delete db.clocks[req.user.username]; res.json({ now: new Date().toISOString() }); });

  const mine = (req, res) => {
    const o = db.orders.find(x => x.id === req.params.id && x.username === req.user.username);
    if (!o) fail(res, 404, 'Order not found');
    return o;
  };
  const at = (o, status) => { const h = (o.history || []).slice().reverse().find(x => x.status === status); return h ? Date.parse(h.at) : null; };
  const mail = (o, subject, body) => { const u = db.users[o.username]; if (u && u.email) sendMail(u.email, subject, body, null, o.id); };
  const remaining = i => i.qty - (i.cancelledQty || 0) - (i.returnedQty || 0);
  // refund for some units of a line: its share of the discount comes off, tax is added back
  const unitRefund = (o, i) => r2(i.price * (o.subtotal ? 1 - (o.discount || 0) / o.subtotal : 1) * 1.08);
  const addRefund = (o, refund) => {
    o.refunds = o.refunds || [];
    o.refunds.push(refund);
    o.refunded = r2((o.refunded || 0) + refund.amount);
  };
  // checks [{ lineId, qty }] against what is left on the order
  function pickLines(o, wanted, field) {
    if (!Array.isArray(wanted) || !wanted.length) return { error: [422, 'Choose at least one item'] };
    const picked = [];
    for (const w of wanted) {
      const line = o.items.find(i => i.lineId === w.lineId);
      if (!line) return { error: [404, `Item ${w.lineId} is not on this order`] };
      const left = field === 'returnedQty' ? line.qty - (line.cancelledQty || 0) - (line.returnedQty || 0) - (line.returnRequestedQty || 0) : remaining(line);
      if (!Number.isInteger(w.qty) || w.qty < 1 || w.qty > left) return { error: [422, `Quantity for ${line.name} must be between 1 and ${left}`] };
      picked.push({ line, qty: w.qty });
    }
    return { picked };
  }

  /* ---------- ORD-02: tracking ---------- */
  api.get('/orders/:id/tracking', auth, (req, res) => {
    const o = mine(req, res); if (!o) return;
    const now = nowOf(req);
    const events = [];
    const push = (t, status, location, description) => { if (t !== null && t <= now) events.push({ at: new Date(t).toISOString(), status, location, description }); };
    push(at(o, 'Placed'), 'Placed', 'Online', 'Order received');
    push(at(o, 'Processing'), 'Processing', 'Austin fulfilment centre', 'Packed and labelled');
    const shipped = at(o, 'Shipped'), delivered = at(o, 'Delivered');
    if (shipped !== null && o.tracking) {
      push(shipped, 'Shipped', 'Austin fulfilment centre', `Picked up by ${o.tracking.carrier}`);
      for (const [h, loc, text] of [[2, 'Regional sorting hub', 'Arrived at sorting hub'], [6, 'Regional sorting hub', 'Departed sorting hub'], [20, o.address.city, 'Out for delivery']]) {
        const t = shipped + h * 3600e3;
        if (delivered === null || t < delivered) push(t, 'In transit', loc, text);
      }
    }
    push(delivered, 'Delivered', o.address.city, 'Delivered to the front door');
    push(at(o, 'Cancelled'), 'Cancelled', 'Online', 'Order cancelled');
    events.reverse().sort((a, b) => b.at.localeCompare(a.at)); // newest first; ties keep the later step first
    const days = { standard: 7, express: 3, nextday: 1 }[o.shippingMethod] || 7;
    res.json({
      orderId: o.id, status: o.status, carrier: o.tracking ? o.tracking.carrier : null, trackingNumber: o.tracking ? o.tracking.trackingNumber : null,
      estimatedDelivery: o.status === 'Cancelled' ? null : new Date((shipped || Date.parse(o.createdAt)) + days * DAY).toISOString(),
      deliveredAt: delivered ? new Date(delivered).toISOString() : null, events
    });
  });

  /* ---------- ORD-03: cancel some items before the order ships ---------- */
  api.post('/orders/:id/cancel-items', auth, (req, res) => {
    const o = mine(req, res); if (!o) return;
    if (!['Placed', 'Processing'].includes(o.status)) return fail(res, 409, `Items cannot be cancelled once the order is ${o.status.toLowerCase()}`);
    const r = pickLines(o, (req.body || {}).items, 'cancelledQty');
    if (r.error) return fail(res, ...r.error);
    let amount = 0;
    const items = [];
    for (const { line, qty } of r.picked) {
      line.cancelledQty = (line.cancelledQty || 0) + qty;
      adjustStock(db.products.find(x => x.id === line.productId), line.variant, qty);
      amount += (bug(req) ? line.price : unitRefund(o, line)) * qty; // BUG-10: bug mode refunds the price without tax
      items.push({ lineId: line.lineId, name: line.name, qty });
    }
    const refund = { id: `RF-${o.id.slice(4)}-${(o.refunds || []).length + 1}`, type: 'cancellation', items, amount: r2(amount), at: new Date().toISOString() };
    addRefund(o, refund);
    o.updatedAt = refund.at;
    const everything = o.items.every(i => remaining(i) === 0);
    if (everything) {
      o.status = 'Cancelled'; o.history.push({ status: 'Cancelled', at: refund.at });
      emit(o.username, { type: 'order-status', orderId: o.id, status: 'Cancelled' });
    }
    mail(o, `Items cancelled on order ${o.id}`, `We cancelled ${items.map(i => `${i.qty} × ${i.name}`).join(', ')}. $${refund.amount.toFixed(2)} will be refunded to your original payment method.`);
    res.json({ order: o, refund });
  });

  /* ---------- ORD-04: returns within 30 days of delivery ---------- */
  api.get('/returns/reasons', (req, res) => res.json(RETURN_REASONS));
  api.get('/orders/:id/returns', auth, (req, res) => {
    const o = mine(req, res); if (!o) return;
    const delivered = at(o, 'Delivered');
    const deadline = delivered === null ? null : delivered + RETURN_DAYS * DAY;
    res.json({ eligible: o.status === 'Delivered' && deadline !== null && nowOf(req) <= deadline, returnBy: deadline ? new Date(deadline).toISOString() : null, returns: o.returns || [] });
  });
  api.post('/orders/:id/returns', auth, (req, res) => {
    const o = mine(req, res); if (!o) return;
    if (o.status !== 'Delivered') return fail(res, 409, 'Only delivered orders can be returned');
    const deadline = at(o, 'Delivered') + RETURN_DAYS * DAY;
    if (nowOf(req) > deadline) return fail(res, 409, `The ${RETURN_DAYS}-day return window closed on ${new Date(deadline).toISOString().slice(0, 10)}`, { code: 'return_window_closed' });
    const { items, reason } = req.body || {};
    if (!RETURN_REASONS.includes(reason)) return fail(res, 422, 'Validation failed', { fields: { reason: 'Choose a reason for the return' } });
    const r = pickLines(o, items, 'returnedQty');
    if (r.error) return fail(res, ...r.error);
    o.returns = o.returns || [];
    const now = new Date().toISOString();
    const ret = {
      id: `RET-${o.id.slice(4)}-${o.returns.length + 1}`, orderId: o.id, status: 'Requested', reason,
      items: r.picked.map(({ line, qty }) => ({ lineId: line.lineId, name: line.name, qty })),
      amount: r2(r.picked.reduce((s, { line, qty }) => s + unitRefund(o, line) * qty, 0)),
      history: [{ status: 'Requested', at: now }], createdAt: now
    };
    for (const { line, qty } of r.picked) line.returnRequestedQty = (line.returnRequestedQty || 0) + qty;
    o.returns.push(ret);
    mail(o, `Return ${ret.id} requested`, `We received your return request for ${ret.items.map(i => `${i.qty} × ${i.name}`).join(', ')}. Print the label from your order page.`);
    res.status(201).json(ret);
  });

  function moveReturn(ret, to) {
    const o = db.orders.find(x => x.id === ret.orderId);
    const from = ret.status;
    if (from === 'Rejected' || from === 'Refunded') return [409, `Return is already ${from.toLowerCase()}`];
    if (to === 'Rejected') {
      for (const it of ret.items) { const line = o.items.find(i => i.lineId === it.lineId); line.returnRequestedQty -= it.qty; }
    } else {
      const fi = RETURN_FLOW.indexOf(from), ti = RETURN_FLOW.indexOf(to);
      if (ti === -1) return [422, `Status must be one of: ${[...RETURN_FLOW.slice(1), 'Rejected'].join(', ')}`];
      if (ti !== fi + 1) return [409, `A ${from.toLowerCase()} return cannot become ${to.toLowerCase()}`];
    }
    ret.status = to;
    const now = new Date().toISOString();
    ret.history.push({ status: to, at: now });
    if (to === 'Refunded') {
      for (const it of ret.items) {
        const line = o.items.find(i => i.lineId === it.lineId);
        line.returnRequestedQty -= it.qty; line.returnedQty = (line.returnedQty || 0) + it.qty;
        adjustStock(db.products.find(x => x.id === line.productId), line.variant, it.qty);
      }
      addRefund(o, { id: `RF-${ret.id.slice(4)}`, type: 'return', returnId: ret.id, items: ret.items, amount: ret.amount, at: now });
    }
    const words = { Approved: 'was approved. Drop the parcel at any carrier point.', Refunded: `is complete. $${ret.amount.toFixed(2)} was refunded.`, Rejected: 'was rejected. Contact support if you think this is wrong.' };
    mail(o, `Return ${ret.id} ${to.toLowerCase()}`, `Your return ${ret.id} ${words[to]}`);
    emit(o.username, { type: 'return-status', orderId: o.id, returnId: ret.id, status: to });
    return null;
  }
  const findReturn = id => { for (const o of db.orders) for (const r of o.returns || []) if (r.id === id) return r; return null; };

  // Admin moves a return along: Requested -> Approved -> Refunded, or Rejected
  api.get('/admin/returns', auth, admin, (req, res) => res.json(db.orders.flatMap(o => o.returns || [])));
  api.patch('/admin/returns/:id', auth, admin, (req, res) => {
    const ret = findReturn(req.params.id);
    if (!ret) return fail(res, 404, 'Return not found');
    const err = moveReturn(ret, (req.body || {}).status);
    if (err) return fail(res, ...err);
    res.json(ret);
  });
  // Test control: move one of your own returns to its next status
  api.post('/test/returns/:id/advance', auth, (req, res) => {
    const ret = findReturn(req.params.id);
    const o = ret && db.orders.find(x => x.id === ret.orderId);
    if (!ret || o.username !== req.user.username) return fail(res, 404, 'Return not found');
    const to = (req.body || {}).status || RETURN_FLOW[RETURN_FLOW.indexOf(ret.status) + 1];
    const err = moveReturn(ret, to);
    if (err) return fail(res, ...err);
    res.json(ret);
  });

  /** Called when an order ships: give it a carrier and tracking number. */
  function assignTracking(o) {
    if (o.tracking) return;
    const n = Number(String(o.id).replace(/\D/g, '')) || 0;
    o.tracking = { carrier: CARRIERS[n % CARRIERS.length], trackingNumber: `VX${String(n * 7919).padStart(10, '0')}` };
  }
  return { assignTracking, nowOf };
};
