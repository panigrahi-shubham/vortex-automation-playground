// SRS MSG-02: message center. Buyer ↔ seller and buyer ↔ support conversations with order context,
// unread counts and image attachments. Legacy memory mode only.
import { $, $$, api, esc, money, toast, state, requireAuth, setTitle, fmtDate, navigate, openModal, isDatabaseMode, refreshUnread, ApiError, showErrors, clearErrors, formAlert, busy } from '../core.js';

const FILTERS = [['all', 'All'], ['unread', 'Unread'], ['support', 'Support'], ['sellers', 'Sellers']];
const MAX_FILE = 5 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const ROLE_BADGE = { seller: 'SELLER', support: 'SUPPORT', buyer: 'BUYER' };
const blobs = new Map(); // upload id -> object URL, so images load once per page

const when = iso => {
  const d = new Date(iso), now = new Date();
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const initialsOf = name => esc(String(name || '?').replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?');
const kb = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export async function render(el, { params = [], query, isCurrent = () => true } = {}) {
  setTitle('Messages');
  if (isDatabaseMode()) {
    el.innerHTML = '<section class="card empty"><h1>Messages</h1><p>The message center is available in legacy memory mode. In PostgreSQL mode use the marketplace enquiry inbox.</p><a class="btn" href="/marketplace">Open the marketplace</a></section>';
    return;
  }
  if (!requireAuth()) return;
  const role = state.user && state.user.role;
  let filter = 'all', q = '', threadId = params[0] || null;

  el.innerHTML = `<div class="msg-center" data-testid="message-center">
    <aside class="card msg-pane" aria-label="Conversations">
      <div class="spread msg-pane-head"><h1>Messages</h1>${role === 'support' ? '' : '<button class="btn sm" type="button" data-testid="new-message">New message</button>'}</div>
      <input type="search" class="msg-search" placeholder="Search messages" aria-label="Search messages" data-testid="message-search">
      <div class="msg-filters" role="group" aria-label="Show">${FILTERS.map(([id, label]) => `<button type="button" class="chip" data-filter="${id}" aria-pressed="${id === 'all'}" data-testid="message-filter-${id}">${label}</button>`).join('')}</div>
      <p class="small muted" data-testid="unread-summary" aria-live="polite"></p>
      <ul class="thread-list" data-testid="thread-list"></ul>
    </aside>
    <section class="card msg-convo" data-testid="conversation" aria-label="Conversation"></section>
    <aside class="card msg-context" data-testid="thread-context" aria-label="Details"></aside>
  </div>`;
  const listEl = $('[data-testid=thread-list]', el), convo = $('[data-testid=conversation]', el), ctx = $('[data-testid=thread-context]', el);

  async function loadList() {
    const data = await api(`/messages/threads?filter=${filter}${q ? `&q=${encodeURIComponent(q)}` : ''}`, { quiet: true });
    if (!isCurrent()) return;
    $('[data-testid=unread-summary]', el).textContent = data.unread ? `${data.unread} unread message${data.unread === 1 ? '' : 's'}` : 'All caught up';
    listEl.innerHTML = data.items.length ? data.items.map(t => `<li><a class="thread-item ${t.id === threadId ? 'active' : ''} ${t.unread ? 'unread' : ''}" href="/messages/${t.id}" data-thread-id="${t.id}" data-testid="thread-item" ${t.id === threadId ? 'aria-current="true"' : ''}>
        <span class="avatar sm" aria-hidden="true">${initialsOf(t.counterpart.name)}</span>
        <span class="thread-main"><span class="spread"><strong class="thread-title" data-testid="thread-title">${esc(t.orderId ? `Order ${t.orderId}` : t.counterpart.name)}</strong><span class="small muted">${when(t.updatedAt)}</span></span>
          <span class="thread-preview small"><span class="badge role-${t.counterpart.role}" data-testid="thread-kind">${ROLE_BADGE[t.counterpart.role]}</span> ${esc(t.lastMessage ? t.lastMessage.preview : '')}</span></span>
        ${t.unread ? `<span class="unread-dot" data-testid="thread-unread" aria-label="${t.unread} unread">${t.unread}</span>` : ''}</a></li>`).join('')
      : `<li class="muted small thread-empty" data-testid="threads-empty">${filter === 'all' && !q ? 'No conversations yet.' : 'No conversations match.'}</li>`;
    refreshUnread();
  }

  async function loadThread() {
    if (!threadId) {
      convo.innerHTML = '<div class="empty msg-empty" data-testid="no-thread-selected"><h2>Choose a conversation</h2><p class="muted">Or start a new one with a seller or our support team.</p></div>';
      ctx.innerHTML = '<p class="muted small">Order details and the people in a conversation appear here.</p>';
      return;
    }
    let t;
    try { t = await api(`/messages/threads/${encodeURIComponent(threadId)}`, { quiet: true }); }
    catch (err) {
      if (err instanceof ApiError && err.status === 404) { convo.innerHTML = '<div class="empty" data-testid="thread-not-found"><h2>Conversation not found</h2></div>'; ctx.innerHTML = ''; return; }
      throw err;
    }
    if (!isCurrent()) return;
    setTitle(t.subject);
    const mine = m => m.from === state.user.username;
    convo.innerHTML = `<header class="convo-head spread"><div><h2 data-testid="thread-subject">${esc(t.subject)}</h2>
        <p class="small muted">${t.people.map(p => esc(p.name)).join(', ')}</p></div>
        <span class="badge ${t.status === 'resolved' ? 'ok' : 'info'}" data-testid="thread-status">${t.status === 'resolved' ? 'Resolved' : 'Open'}</span></header>
      <div class="msg-log" role="log" aria-live="polite" aria-label="Messages" data-testid="message-log">${t.messages.map(m => m.role === 'system'
        ? `<div class="msg-note small muted" data-testid="system-note">${esc(m.body)} · ${when(m.at)}</div>`
        : `<div class="chat-msg ${mine(m) ? 'mine' : 'theirs'}" data-testid="message" data-message-id="${m.id}">
            ${mine(m) ? '' : `<p class="msg-from small"><strong>${esc(m.fromName)}</strong> <span class="badge role-${m.role}">${ROLE_BADGE[m.role] || ''}</span></p>`}
            ${m.body ? `<div class="bubble" data-testid="message-body">${esc(m.body).replace(/\n/g, '<br>')}</div>` : ''}
            ${m.attachments.length ? `<div class="msg-attachments">${m.attachments.map(a => `<figure class="msg-attachment" data-testid="message-attachment"><img alt="${esc(a.name)}" data-upload="${esc(a.id)}"><figcaption class="small muted">${esc(a.name)} · ${kb(a.size)}</figcaption></figure>`).join('')}</div>` : ''}
            <p class="small muted msg-time">${when(m.at)}</p></div>`).join('')}</div>
      <form class="composer" data-testid="composer" novalidate>
        <div class="composer-row">
          <label class="btn secondary attach-btn" title="Attach images"><span aria-hidden="true">📎</span><span class="sr-only">Attach images</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden data-testid="attach-input"></label>
          <div class="field composer-field" data-field="body"><label class="sr-only" for="msg-body">Message</label>
            <textarea id="msg-body" name="body" rows="2" maxlength="2000" placeholder="Write a message… (Enter to send, Shift+Enter for a new line)" data-testid="message-input"></textarea>
            <p class="field-error" data-testid="message-error"></p></div>
          <button class="btn" data-testid="send-message">Send</button>
        </div>
        <ul class="pending-attachments" data-testid="pending-attachments"></ul>
        <p class="small muted">PNG, JPG or WebP up to 5 MB each, at most 4 per message.</p>
      </form>`;
    const log = $('[data-testid=message-log]', convo);
    log.scrollTop = log.scrollHeight;
    loadImages(convo);
    bindComposer(t);
    const o = t.order;
    ctx.innerHTML = `${o ? `<section data-testid="thread-order"><h3>Order</h3><dl class="kv small">
        <dt>Number</dt><dd><a class="mono" href="/orders/${encodeURIComponent(o.id)}" data-testid="thread-order-id">${esc(o.id)}</a></dd>
        <dt>Status</dt><dd data-testid="thread-order-status">${esc(o.status)}</dd>
        <dt>Total</dt><dd data-testid="thread-order-total">${money(o.total)}</dd>
        <dt>Items</dt><dd>${o.itemCount} · ${o.items.map(esc).join(', ')}</dd>
        ${o.tracking ? `<dt>Tracking</dt><dd class="mono">${esc(o.tracking.carrier)} · ${esc(o.tracking.number)}</dd>` : ''}</dl></section>` : ''}
      ${t.product ? `<section data-testid="thread-product"><h3>Product</h3><p class="small"><a href="/product/${t.product.id}">${esc(t.product.name)}</a> · ${money(t.product.price)}</p></section>` : ''}
      <section><h3>People</h3><ul class="plain small" data-testid="thread-people">${t.people.map(p => `<li>${esc(p.name)} · ${esc(p.role)}</li>`).join('')}</ul></section>
      <button class="btn secondary block" type="button" data-testid="toggle-resolved">${t.status === 'resolved' ? 'Reopen conversation' : 'Mark as resolved'}</button>
      <button class="btn link block" type="button" data-testid="mark-unread">Mark as unread</button>`;
    $('[data-testid=toggle-resolved]', ctx).onclick = async e => {
      await busy(e.currentTarget, () => api(`/messages/threads/${t.id}`, { method: 'PATCH', body: { status: t.status === 'resolved' ? 'open' : 'resolved' } }));
      await Promise.all([loadThread(), loadList()]);
    };
    $('[data-testid=mark-unread]', ctx).onclick = async () => {
      await api(`/messages/threads/${t.id}/read`, { method: 'POST', body: { read: false } });
      threadId = null;
      history.replaceState(null, '', '/messages');
      await Promise.all([loadThread(), loadList()]);
      toast('Marked as unread');
    };
  }

  function bindComposer(t) {
    const form = $('[data-testid=composer]', convo), input = $('[data-testid=attach-input]', form), pendingEl = $('[data-testid=pending-attachments]', form);
    const pending = [];
    const drawPending = () => {
      pendingEl.innerHTML = pending.map((a, i) => `<li class="chip" data-testid="pending-attachment">${esc(a.name)} · ${kb(a.size)} <button type="button" class="link" data-remove="${i}" aria-label="Remove ${esc(a.name)}">✕</button></li>`).join('');
      $$('[data-remove]', pendingEl).forEach(b => (b.onclick = () => { pending.splice(+b.dataset.remove, 1); drawPending(); }));
    };
    input.onchange = async () => {
      clearErrors(form);
      for (const file of [...input.files]) {
        if (!TYPES.includes(file.type) || file.size > MAX_FILE) { showErrors(form, { body: `${file.name} was not added: use PNG, JPG or WebP up to 5 MB` }); continue; }
        if (pending.length >= 4) { showErrors(form, { body: 'Attach at most 4 images' }); break; }
        try { pending.push(await api(`/uploads?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })); }
        catch (err) { showErrors(form, { body: err.message }); }
      }
      input.value = '';
      drawPending();
    };
    const text = $('[data-testid=message-input]', form);
    text.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    form.onsubmit = async e => {
      e.preventDefault();
      clearErrors(form);
      const body = text.value.trim();
      if (!body && !pending.length) return showErrors(form, { body: 'Write a message or attach an image' });
      try {
        await busy($('[data-testid=send-message]', form), () => api(`/messages/threads/${t.id}/messages`, { method: 'POST', body: { body, attachments: pending.map(a => a.id) } }), 'Sending…');
      } catch (err) { return showErrors(form, err.fields || { body: err.message }); }
      await Promise.all([loadThread(), loadList()]);
      $('[data-testid=message-input]', convo)?.focus();
    };
  }

  $$('[data-filter]', el).forEach(b => (b.onclick = () => {
    filter = b.dataset.filter;
    $$('[data-filter]', el).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    loadList();
  }));
  let timer;
  $('[data-testid=message-search]', el).oninput = e => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); loadList(); }, 250); };
  listEl.addEventListener('click', e => {
    const a = e.target.closest('[data-thread-id]');
    if (!a || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    threadId = a.dataset.threadId;
    history.pushState(null, '', `/messages/${threadId}`);
    $$('[data-thread-id]', listEl).forEach(x => { const on = x === a; x.classList.toggle('active', on); on ? x.setAttribute('aria-current', 'true') : x.removeAttribute('aria-current'); });
    loadThread().then(loadList);
  });
  const newBtn = $('[data-testid=new-message]', el);
  if (newBtn) newBtn.onclick = () => newMessage({});

  await Promise.all([loadThread(), loadList()]);
  if (query && query.get('new')) history.replaceState(null, '', location.pathname);
  if (query && query.get('new') && role !== 'support') newMessage({ kind: query.get('new'), orderId: query.get('order'), productId: query.get('product'), sellerId: query.get('seller') });
}

async function loadImages(root) {
  for (const img of $$('img[data-upload]', root)) {
    const id = img.dataset.upload;
    if (!blobs.has(id)) {
      try {
        const res = await api(`/uploads/${encodeURIComponent(id)}`, { raw: true, quiet: true });
        if (!res.ok) continue;
        blobs.set(id, URL.createObjectURL(await res.blob()));
      } catch { continue; }
    }
    img.src = blobs.get(id);
  }
}

/** The New message dialog. Opened from the button, or prefilled by ?new=seller&product= / ?new=support&order=. */
async function newMessage({ kind = 'support', orderId = null, productId = null, sellerId = null }) {
  const [orders, sellers, product] = await Promise.all([
    api('/orders', { quiet: true }).catch(() => []),
    api('/sellers', { quiet: true }).catch(() => []),
    productId ? api(`/products/${encodeURIComponent(productId)}`, { quiet: true }).catch(() => null) : null
  ]);
  if (product) sellerId = product.sellerId;
  const own = state.user && state.user.username;
  const m = openModal(`<h2 data-modal-title>New message</h2>
    <form data-testid="new-message-form" novalidate>
      <fieldset class="field" data-field="kind"><legend class="label">To</legend>
        <label class="check"><input type="radio" name="kind" value="support" ${kind !== 'seller' ? 'checked' : ''} data-testid="new-kind-support"> Vortex support</label>
        <label class="check"><input type="radio" name="kind" value="seller" ${kind === 'seller' ? 'checked' : ''} data-testid="new-kind-seller"> A seller</label>
        <p class="field-error"></p></fieldset>
      <div class="field" data-field="sellerId" data-seller-only><label for="nm-seller">Seller</label>
        <select id="nm-seller" name="sellerId" data-testid="new-seller"><option value="">Choose a seller</option>${sellers.filter(s => s.id !== own).map(s => `<option value="${esc(s.id)}" ${s.id === sellerId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
        <p class="field-error"></p></div>
      ${product ? `<p class="small" data-testid="new-product">About <strong>${esc(product.name)}</strong></p><input type="hidden" name="productId" value="${product.id}">` : ''}
      <div class="field" data-field="orderId"><label for="nm-order">Order (optional)</label>
        <select id="nm-order" name="orderId" data-testid="new-order"><option value="">No order</option>${orders.map(o => `<option value="${esc(o.id)}" ${o.id === orderId ? 'selected' : ''}>${esc(o.id)} · ${esc(o.status)} · ${money(o.total)}</option>`).join('')}</select>
        <p class="field-error"></p></div>
      <div class="field" data-field="subject"><label for="nm-subject">Subject (optional)</label><input id="nm-subject" name="subject" maxlength="120" data-testid="new-subject"><p class="field-error"></p></div>
      <div class="field" data-field="body"><label for="nm-body">Message</label><textarea id="nm-body" name="body" rows="4" maxlength="2000" data-testid="new-body"></textarea><p class="field-error"></p></div>
      <div class="modal-actions"><button type="button" class="btn secondary" data-testid="new-cancel">Cancel</button><button class="btn" data-testid="new-send">Send message</button></div>
    </form>`, { label: 'New message', testid: 'new-message-dialog' });
  const form = $('form', m.el);
  const sync = () => { const seller = form.kind.value === 'seller'; $('[data-seller-only]', form).hidden = !seller; };
  $$('[name=kind]', form).forEach(r => (r.onchange = sync));
  sync();
  $('[data-testid=new-cancel]', form).onclick = () => m.close();
  form.body.focus();
  form.onsubmit = async e => {
    e.preventDefault();
    clearErrors(form);
    const b = { kind: form.kind.value, body: form.body.value.trim(), subject: form.subject.value.trim() || undefined, orderId: form.orderId.value || undefined };
    if (b.kind === 'seller') { b.sellerId = form.sellerId.value || undefined; if (form.productId) b.productId = +form.productId.value; }
    try {
      const t = await busy($('[data-testid=new-send]', form), () => api('/messages/threads', { method: 'POST', body: b }), 'Sending…');
      m.close();
      toast('Message sent');
      navigate(`/messages/${t.id}`);
    } catch (err) {
      if (err.fields) showErrors(form, err.fields); else formAlert(form, err.message);
    }
  };
}
