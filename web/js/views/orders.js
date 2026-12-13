import { $, $$, api, esc, money, toast, state, requireAuth, setTitle, fmtDate, confirmDialog, navigate, refreshCounts, ApiError, isDatabaseMode, openModal, variantText } from '../core.js';

const STATUSES = ['Placed', 'Processing', 'Shipped', 'Delivered', 'Cancelled'];
const badge = s => `<span class="badge status-${s}" data-testid="order-status">${s}</span>`;
function live(isCurrent, fn) {
  const h = e => { if (!isCurrent()) return window.removeEventListener('order-status', h); fn(e.detail); };
  window.addEventListener('order-status', h);
}

/* ================= LIST ================= */
export async function list(el, { query, isCurrent }) {
  if (!requireAuth()) return;
  setTitle('My orders');
  const status = STATUSES.includes(query.get('status')) ? query.get('status') : '';
  const orders = await api(`/orders${status ? `?status=${status}` : ''}`);
  if (!isCurrent()) return;
  el.innerHTML = `<div class="page-head"><h1>My orders</h1><span class="muted" data-testid="orders-count">${orders.length} order${orders.length === 1 ? '' : 's'}</span></div>
    <div class="row" role="group" aria-label="Filter by status" style="margin-bottom:14px" data-testid="status-filters">
      ${['', ...STATUSES].map(s => `<a class="btn sm ${s === status ? '' : 'secondary'}" href="/orders${s ? `?status=${s}` : ''}" aria-current="${s === status ? 'true' : 'false'}" data-testid="filter-${s || 'all'}">${s || 'All'}</a>`).join('')}
    </div>
    ${orders.length ? `<div class="card table-wrap"><table data-testid="orders-table"><caption class="sr-only">Your orders</caption>
      <thead><tr><th scope="col">Order</th><th scope="col">Placed</th><th scope="col" class="num">Items</th><th scope="col" class="num">Total</th><th scope="col">Status</th></tr></thead>
      <tbody>${orders.map(o => `<tr data-testid="order-row" data-order-id="${esc(o.id)}"><td><a href="/orders/${esc(o.id)}" data-testid="order-link">${esc(o.id)}</a></td><td>${fmtDate(o.createdAt)}</td>
        <td class="num">${o.items.reduce((s, i) => s + i.qty, 0)}</td><td class="num" data-testid="order-row-total">${money(o.total)}</td><td>${badge(o.status)}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="card empty" data-testid="orders-empty"><div class="big">📦</div><p><strong>${status ? `No ${status.toLowerCase()} orders` : 'No orders yet'}</strong></p><a class="btn" href="/shop">Start shopping</a></div>`}`;
  live(isCurrent, d => {
    const row = $(`[data-order-id="${d.orderId}"]`, el);
    if (row) $('[data-testid=order-status]', row).outerHTML = badge(d.status);
  });
}

/* ================= DETAIL ================= */
export async function detail(el, { params, isCurrent }) {
  if (!requireAuth()) return;
  let o;
  try { o = await api(`/orders/${encodeURIComponent(params[0])}`); }
  catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      el.innerHTML = `<div class="empty" data-testid="order-not-found"><div class="big">🔎</div><h1>Order not found</h1><p>We couldn't find <code>${esc(params[0])}</code> in your account.</p><a class="btn" href="/orders">Back to orders</a></div>`;
      return;
    }
    throw err;
  }
  if (!isCurrent()) return;
  setTitle(`Order ${o.id}`);
  let tracking = null, returns = null, reasons = [];
  // SRS ORD-02 / ORD-04: parcel tracking and returns (memory mode)
  const loadExtras = async () => {
    if (isDatabaseMode()) return;
    [tracking, returns] = await Promise.all([api(`/orders/${encodeURIComponent(o.id)}/tracking`, { quiet: true }).catch(() => null), api(`/orders/${encodeURIComponent(o.id)}/returns`, { quiet: true }).catch(() => null)]);
  };
  await loadExtras();
  if (!isCurrent()) return;
  const draw = () => {
    const flow = o.status === 'Cancelled' ? ['Placed', 'Cancelled'] : ['Placed', 'Processing', 'Shipped', 'Delivered'];
    const at = s => (o.history.slice().reverse().find(h => h.status === s) || {}).at;
    const cancellable = ['Placed', 'Processing'].includes(o.status);
    const memory = !isDatabaseMode();
    const left = i => i.qty - (i.cancelledQty || 0) - (i.returnedQty || 0);
    const unitsLeft = o.items.reduce((n, i) => n + left(i), 0);
    const pay = o.payment || {};
    el.innerHTML = `<nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="/orders">My orders</a></li><li aria-current="page">${esc(o.id)}</li></ol></nav>
      <div class="page-head"><div><h1 data-testid="order-heading">Order ${esc(o.id)}</h1><p class="muted small" style="margin:0">Placed ${fmtDate(o.createdAt)}</p></div>
        <div class="row">${badge(o.status)}
          ${isDatabaseMode()
            ? '<button class="btn secondary sm" id="download-invoice" data-testid="download-invoice">⬇ Invoice</button>'
            : `<a class="btn secondary sm" href="/api/orders/${encodeURIComponent(o.id)}/invoice?token=${encodeURIComponent(state.token)}" download data-testid="download-invoice">⬇ Invoice</a>`}
          <button class="btn secondary sm" id="buy-again" data-testid="buy-again">Buy again</button>
          ${cancellable && memory && unitsLeft > 1 ? '<button class="btn secondary sm" id="cancel-items" data-testid="cancel-items">Cancel items</button>' : ''}
          ${memory && returns && returns.eligible ? '<button class="btn secondary sm" id="return-items" data-testid="return-items">Return items</button>' : ''}
          ${memory ? `<a class="btn secondary sm" href="/messages?new=support&order=${encodeURIComponent(o.id)}" data-testid="order-get-help">Get help</a>` : ''}
          ${cancellable ? '<button class="btn danger sm" id="cancel" data-testid="cancel-order">Cancel order</button>' : ''}</div></div>
      ${memory && returns && returns.returnBy && o.status === 'Delivered' ? `<p class="small muted" data-testid="return-window">${returns.eligible ? `Returns are free until ${fmtDate(returns.returnBy)}.` : `The return window closed on ${fmtDate(returns.returnBy)}.`}</p>` : ''}
      <div class="cart-layout">
        <div class="stack">
          <section class="card" aria-label="Items"><h2>Items</h2><div class="table-wrap"><table data-testid="order-items"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Total</th></tr></thead>
            <tbody>${o.items.map(i => `<tr data-testid="order-item"><td><a href="/product/${i.productId}">${esc(i.name)}</a>${i.variant ? `<div class="small muted">${esc(variantText(i.variant))}</div>` : ''}</td><td class="num">${i.qty}${i.cancelledQty ? `<div class="small muted" data-testid="item-cancelled">${i.cancelledQty} cancelled</div>` : ''}${i.returnedQty ? `<div class="small muted" data-testid="item-returned">${i.returnedQty} returned</div>` : ''}</td><td class="num">${money(i.price)}</td><td class="num">${money(i.lineTotal)}</td></tr>`).join('')}</tbody></table></div></section>
          <section class="card grid-2" aria-label="Shipping and payment">
            <div data-testid="order-address"><h3>Ship to</h3>${esc(o.address.fullName)}<br>${esc(o.address.line1)}${o.address.line2 ? `, ${esc(o.address.line2)}` : ''}<br>${esc(o.address.city)}, ${esc(o.address.state)} ${esc(o.address.zip)}<br>${esc(o.address.country)} · ${esc(o.address.phone)}</div>
            <div data-testid="order-payment"><h3>Payment</h3>${pay.last4 ? `${esc(pay.brand)} ending in ${esc(pay.last4)}` : `${esc(pay.brand || 'Payment')}${pay.account ? ` · ${esc(pay.account)}` : pay.upiId ? ` · ${esc(pay.upiId)}` : ''}`}<h3 style="margin-top:14px">Delivery</h3>${esc(o.shippingMethod)}</div>
          </section>
        </div>
        <div class="stack">
          ${tracking && tracking.trackingNumber ? `<section class="card" aria-label="Parcel tracking" data-testid="parcel-tracking"><h2>Parcel</h2>
            <p><span data-testid="tracking-carrier">${esc(tracking.carrier)}</span> · <span class="mono" data-testid="tracking-number">${esc(tracking.trackingNumber)}</span></p>
            ${tracking.deliveredAt ? `<p class="small" data-testid="tracking-delivered">Delivered ${fmtDate(tracking.deliveredAt)}</p>` : tracking.estimatedDelivery ? `<p class="small" data-testid="tracking-eta">Expected by ${fmtDate(tracking.estimatedDelivery)}</p>` : ''}
            <ol class="tracking-events" data-testid="tracking-events">${tracking.events.map(ev => `<li data-testid="tracking-event"><strong>${esc(ev.description)}</strong><div class="small muted">${esc(ev.location)} · ${fmtDate(ev.at)}</div></li>`).join('')}</ol></section>` : ''}
          <section class="card" aria-label="Tracking"><h2>Tracking</h2><ol class="timeline" data-testid="order-timeline">${flow.map(s => `<li class="${at(s) ? '' : 'pending'}" data-testid="timeline-${s.toLowerCase()}" data-done="${!!at(s)}"><strong>${s}</strong><div class="small muted">${at(s) ? fmtDate(at(s)) : 'Pending'}</div></li>`).join('')}</ol></section>
          <section class="card summary" aria-label="Totals"><dl>
            <dt>Subtotal</dt><dd data-testid="order-subtotal">${money(o.subtotal)}</dd>
            ${o.discount ? `<dt class="discount">Discount${o.coupon ? ` (${esc(o.coupon)})` : ''}</dt><dd class="discount" data-testid="order-discount">−${money(o.discount)}</dd>` : ''}
            <dt>Shipping</dt><dd data-testid="order-shipping">${o.shipping ? money(o.shipping) : 'Free'}</dd>
            <dt>Tax</dt><dd data-testid="order-tax">${money(o.tax)}</dd>
            <dt class="total">Total</dt><dd class="total" data-testid="order-total">${money(o.total)}</dd>
            ${o.refunded ? `<dt>Refunded</dt><dd data-testid="order-refunded">−${money(o.refunded)}</dd>` : ''}</dl></section>
          ${(o.refunds || []).length ? `<section class="card" aria-label="Refunds" data-testid="order-refunds"><h2>Refunds</h2><ul class="plain">${o.refunds.map(r => `<li data-testid="refund-row" data-type="${esc(r.type)}"><strong>${money(r.amount)}</strong> · ${r.type === 'return' ? 'Return' : 'Cancelled items'}: ${r.items.map(i => `${i.qty} × ${esc(i.name)}`).join(', ')}<div class="small muted">${fmtDate(r.at)}</div></li>`).join('')}</ul></section>` : ''}
          ${returns && returns.returns.length ? `<section class="card" aria-label="Returns" data-testid="order-returns"><h2>Returns</h2><ul class="plain">${returns.returns.map(r => `<li data-testid="return-row" data-return-id="${esc(r.id)}"><strong>${esc(r.id)}</strong> <span class="badge" data-testid="return-status">${esc(r.status)}</span><div class="small">${r.items.map(i => `${i.qty} × ${esc(i.name)}`).join(', ')} · ${esc(r.reason)} · ${money(r.amount)}</div></li>`).join('')}</ul></section>` : ''}
        </div>
      </div>`;
    const cancel = $('#cancel', el);
    if (cancel) cancel.onclick = async () => {
      if (!await confirmDialog({ title: `Cancel ${o.id}?`, message: 'Your payment will be refunded and items returned to stock.', confirmText: 'Yes, cancel order', cancelText: 'Keep order', danger: true })) return;
      try { o = await api(`/orders/${encodeURIComponent(o.id)}/cancel`, { method: 'POST' }); toast(`Order ${o.id} cancelled`); draw(); }
      catch (err) { toast(err.message, 'error'); }
    };
    // SRS ORD-03: cancel some of the items before the order ships
    const partial = $('#cancel-items', el);
    if (partial) partial.onclick = () => pickItems({
      title: `Cancel items from ${o.id}`, testid: 'cancel-items-modal', confirm: 'Cancel selected items', lines: o.items.filter(i => left(i) > 0).map(i => ({ ...i, max: left(i) })),
      submit: async items => { const r = await api(`/orders/${encodeURIComponent(o.id)}/cancel-items`, { method: 'POST', body: { items } }); o = r.order; toast(`Cancelled. ${money(r.refund.amount)} will be refunded.`); }
    });
    // SRS ORD-04: return delivered items within 30 days
    const ret = $('#return-items', el);
    if (ret) ret.onclick = async () => {
      if (!reasons.length) reasons = await api('/returns/reasons');
      pickItems({
        title: `Return items from ${o.id}`, testid: 'return-modal', confirm: 'Request return', reasons,
        lines: o.items.map(i => ({ ...i, max: i.qty - (i.cancelledQty || 0) - (i.returnedQty || 0) - (i.returnRequestedQty || 0) })).filter(i => i.max > 0),
        submit: async (items, reason) => { const r = await api(`/orders/${encodeURIComponent(o.id)}/returns`, { method: 'POST', body: { items, reason } }); toast(`Return ${r.id} requested`); o = await api(`/orders/${encodeURIComponent(o.id)}`); }
      });
    };
    const invoice = $('#download-invoice', el);
    if (invoice && invoice.tagName === 'BUTTON') invoice.onclick = async () => {
      try {
        const res = await api(`/orders/${encodeURIComponent(o.id)}/invoice`, { raw: true });
        const url = URL.createObjectURL(await res.blob());
        const a = Object.assign(document.createElement('a'), { href: url, download: `invoice-${o.id}.csv` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (err) { toast(err.message, 'error'); }
    };
    $('#buy-again', el).onclick = async () => {
      let added = 0;
      for (const i of o.items) {
        try { await api('/cart', { method: 'POST', body: { productId: i.productId, qty: i.qty, ...(i.variant ? { variant: i.variant } : {}) } }); added++; }
        catch (err) { toast(`${i.name}: ${err.message}`, 'error'); }
      }
      refreshCounts();
      if (added) { toast(`Added ${added} item${added > 1 ? 's' : ''} to your cart`); navigate('/cart'); }
    };
  };
  /** Modal that asks how many of each line to cancel or return. */
  function pickItems({ title, testid, confirm, lines, reasons: why, submit }) {
    const m = openModal(`<h2 data-modal-title>${esc(title)}</h2>
      <form id="pick-form" novalidate>
        <div data-form-alert hidden role="alert" class="alert error" data-testid="pick-error"></div>
        <table class="pick-table"><thead><tr><th>Item</th><th class="num">Quantity</th></tr></thead><tbody>
        ${lines.map(i => `<tr data-testid="pick-line" data-line-id="${esc(i.lineId)}"><td>${esc(i.name)}</td><td class="num"><select aria-label="Quantity of ${esc(i.name)}" data-testid="pick-qty">${Array.from({ length: i.max + 1 }, (_, n) => `<option value="${n}">${n}</option>`).join('')}</select></td></tr>`).join('')}
        </tbody></table>
        ${why ? `<div class="field"><label for="pick-reason">Reason</label><select id="pick-reason" data-testid="return-reason"><option value="">Choose a reason</option>${why.map(r => `<option>${esc(r)}</option>`).join('')}</select></div>` : ''}
        <div class="row" style="justify-content:flex-end;margin-top:12px"><button type="button" class="btn link" data-close>Keep items</button><button class="btn" data-testid="pick-confirm">${esc(confirm)}</button></div>
      </form>`, { label: title, testid });
    const form = $('#pick-form', m.el), alertBox = $('[data-form-alert]', form);
    $('[data-close]', form).onclick = m.close;
    form.onsubmit = async e => {
      e.preventDefault();
      const items = $$('[data-testid=pick-line]', form).map(row => ({ lineId: row.dataset.lineId, qty: +$('select', row).value })).filter(x => x.qty > 0);
      const reason = why ? $('#pick-reason', form).value : undefined;
      const problem = !items.length ? 'Choose at least one item' : why && !reason ? 'Choose a reason for the return' : '';
      if (problem) { alertBox.textContent = problem; alertBox.hidden = false; return; }
      try { await submit(items, reason); m.close(); await loadExtras(); if (isCurrent()) draw(); }
      catch (err) { alertBox.textContent = err.message; alertBox.hidden = false; }
    };
  }
  draw();
  live(isCurrent, async d => { if (d.orderId === o.id) { o = await api(`/orders/${encodeURIComponent(o.id)}`, { quiet: true }); await loadExtras(); if (isCurrent()) draw(); } });
}

