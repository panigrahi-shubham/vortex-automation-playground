// SRS MSG-02: a message center with buyer ↔ seller and buyer ↔ support threads, order context,
// unread counts and image attachments (PNG, JPG or WebP up to 5 MB, uploaded through POST /api/uploads).
// Legacy memory API only.
const MAX_BODY = 2000;
const MAX_ATTACHMENTS = 4;
const KINDS = ['seller', 'support'];
const FILTERS = ['all', 'unread', 'support', 'sellers', 'resolved'];

module.exports = function registerMessageRoutes(api, { db, auth, fail, SELLERS, sellers }) {
  const { canSeeThread, uploadView, sellerName, allProducts } = sellers;
  const userName = u => (db.users[u] && db.users[u].name) || u;
  const roleIn = (t, username) => (t.buyer === username ? 'buyer' : t.kind === 'seller' && t.sellerId === username ? 'seller' : 'support');
  const unreadFor = (t, username) => t.messages.filter(m => m.from !== username && m.from !== 'system' && m.id > (t.reads[username] || 0)).length;
  const myThreads = user => db.threads.filter(t => canSeeThread(t, user));

  function orderSummary(o) {
    if (!o) return null;
    return {
      id: o.id, status: o.status, total: o.total, createdAt: o.createdAt,
      itemCount: o.items.reduce((s, i) => s + i.qty, 0), items: o.items.slice(0, 3).map(i => i.name),
      tracking: o.tracking ? { carrier: o.tracking.carrier, number: o.tracking.trackingNumber } : null
    };
  }
  const people = t => [
    { name: userName(t.buyer), role: 'buyer', username: t.buyer },
    t.kind === 'seller' ? { name: sellerName(t.sellerId), role: 'seller', username: t.sellerId } : { name: t.agent ? userName(t.agent) : 'Vortex support', role: 'support', username: t.agent || null }
  ];
  function counterpart(t, username) {
    if (roleIn(t, username) !== 'buyer') return { name: userName(t.buyer), role: 'buyer' };
    return t.kind === 'seller' ? { name: sellerName(t.sellerId), role: 'seller' } : { name: t.agent ? userName(t.agent) : 'Vortex support', role: 'support' };
  }
  const messageView = m => ({ id: m.id, from: m.from, fromName: m.from === 'system' ? 'Vortex' : userName(m.from), role: m.role, body: m.body, attachments: m.attachments, at: m.at });
  function listItem(t, username) {
    const last = t.messages[t.messages.length - 1];
    return {
      id: t.id, kind: t.kind, subject: t.subject, status: t.status, orderId: t.orderId || null, productId: t.productId || null,
      counterpart: counterpart(t, username), unread: unreadFor(t, username), updatedAt: t.updatedAt,
      lastMessage: last ? { from: last.from, fromName: messageView(last).fromName, preview: last.body ? last.body.slice(0, 80) : `📎 ${last.attachments.length} image${last.attachments.length === 1 ? '' : 's'}`, at: last.at } : null
    };
  }
  function threadView(t, username) {
    return {
      ...listItem(t, username), sellerId: t.sellerId || null, buyer: t.buyer, createdAt: t.createdAt, myRole: roleIn(t, username),
      people: people(t), order: orderSummary(t.orderId && db.orders.find(o => o.id === t.orderId)),
      product: t.productId ? (p => (p ? { id: p.id, name: p.name, price: p.price } : null))(allProducts().find(p => p.id === t.productId)) : null,
      messages: t.messages.map(messageView)
    };
  }
  function findThread(req, res) {
    const t = db.threads.find(x => x.id === req.params.id);
    if (!t || !canSeeThread(t, req.user)) { fail(res, 404, 'Conversation not found'); return null; }
    return t;
  }
  /** Checks a message body and its attachments; attachments must be the sender's own uploads. */
  function readMessage(b, username) {
    const body = String((b && b.body) || '').trim();
    const ids = Array.isArray(b && b.attachments) ? b.attachments : [];
    const f = {};
    if (body.length > MAX_BODY) f.body = `Messages can be up to ${MAX_BODY} characters`;
    if (!body && !ids.length) f.body = 'Write a message or attach an image';
    if (ids.length > MAX_ATTACHMENTS) f.attachments = `Attach at most ${MAX_ATTACHMENTS} images`;
    else if (ids.some(id => !db.uploads[id] || db.uploads[id].owner !== username)) f.attachments = 'Upload each image before attaching it';
    return { f, body, attachments: ids.map(id => { const v = uploadView(db.uploads[id]); return { id: v.id, name: v.name, mime: v.mime, size: v.size }; }) };
  }
  function post(t, user, body, attachments) {
    const role = roleIn(t, user.username);
    const m = { id: db.nextMessage++, from: user.username, role, body, attachments, at: new Date().toISOString() };
    t.messages.push(m);
    t.reads[user.username] = m.id;
    t.updatedAt = m.at;
    if (role === 'support' && !t.agent) t.agent = user.username;
    if (role === 'buyer' && t.status === 'resolved') t.status = 'open';
    return m;
  }

  api.get('/messages/threads', auth, (req, res) => {
    const filter = String(req.query.filter || 'all');
    if (!FILTERS.includes(filter)) return fail(res, 400, `filter must be one of: ${FILTERS.join(', ')}`);
    const q = String(req.query.q || '').trim().toLowerCase();
    const u = req.user.username;
    const list = myThreads(req.user).filter(t =>
      (filter === 'all' || (filter === 'unread' && unreadFor(t, u) > 0) || (filter === 'support' && t.kind === 'support') || (filter === 'sellers' && t.kind === 'seller') || (filter === 'resolved' && t.status === 'resolved')) &&
      (!q || t.subject.toLowerCase().includes(q) || t.messages.some(m => m.body.toLowerCase().includes(q)) || (t.orderId || '').toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
    res.json({ unread: myThreads(req.user).reduce((s, t) => s + unreadFor(t, u), 0), items: list.map(t => listItem(t, u)) });
  });
  api.get('/messages/unread', auth, (req, res) => {
    const mine = myThreads(req.user).map(t => unreadFor(t, req.user.username));
    res.json({ count: mine.reduce((s, n) => s + n, 0), threads: mine.filter(Boolean).length });
  });

  // Body: { kind: 'seller' | 'support', body, attachments?, orderId?, productId?, sellerId?, subject? }
  api.post('/messages/threads', auth, (req, res) => {
    const b = req.body || {};
    const u = req.user;
    if (!KINDS.includes(b.kind)) return fail(res, 422, 'kind must be seller or support', { fields: { kind: 'Choose who to message' } });
    if (u.role === 'support') return fail(res, 403, 'Support agents reply to conversations; they cannot start them');
    const f = {};
    let order = null, product = null, sellerId = null;
    if (b.orderId) {
      order = db.orders.find(o => o.id === b.orderId && o.username === u.username);
      if (!order) f.orderId = 'Choose one of your orders';
    }
    if (b.productId !== undefined && b.productId !== null && b.productId !== '') {
      product = db.products.find(p => p.id === +b.productId);
      if (!product) f.productId = 'Product not found';
    }
    if (b.kind === 'seller') {
      sellerId = b.sellerId || (product && product.sellerId) || null;
      if (!sellerId && order) {
        const ids = [...new Set(order.items.map(i => (allProducts().find(p => p.id === i.productId) || {}).sellerId).filter(Boolean))];
        if (ids.length === 1) sellerId = ids[0];
        else f.sellerId = 'This order has items from more than one seller: choose one';
      }
      if (!sellerId && !f.sellerId) f.sellerId = 'Choose a seller, a product or an order';
      else if (sellerId && !SELLERS[sellerId]) f.sellerId = 'Seller not found';
      else if (sellerId === u.username) f.sellerId = 'You cannot message your own store';
      else if (sellerId && order && !order.items.some(i => (allProducts().find(p => p.id === i.productId) || {}).sellerId === sellerId)) f.orderId = 'This order has nothing from that seller';
    }
    const msg = readMessage(b, u.username);
    Object.assign(f, msg.f);
    const subject = String(b.subject || '').trim() || (order ? `Order ${order.id}` : product ? `About ${product.name}` : 'Help with my account');
    if (subject.length > 120) f.subject = 'Subject can be up to 120 characters';
    if (Object.keys(f).length) return fail(res, 422, 'Validation failed', { fields: f });
    const now = new Date().toISOString();
    const t = {
      id: `THR-${db.nextThread++}`, kind: b.kind, subject, buyer: u.username, sellerId, orderId: order ? order.id : null, productId: product ? product.id : null,
      status: 'open', createdAt: now, updatedAt: now, messages: [], reads: {}, agent: null
    };
    db.threads.push(t);
    post(t, u, msg.body, msg.attachments);
    if (t.kind === 'support') t.messages.push({ id: db.nextMessage++, from: 'system', role: 'system', body: 'Thanks for getting in touch. A member of the support team will reply here, usually within 2 minutes.', attachments: [], at: now });
    t.reads[u.username] = t.messages[t.messages.length - 1].id;
    res.status(201).json(threadView(t, u.username));
  });

  // Reading a conversation marks it read for the caller.
  api.get('/messages/threads/:id', auth, (req, res) => {
    const t = findThread(req, res); if (!t) return;
    const view = threadView(t, req.user.username);
    if (t.messages.length) t.reads[req.user.username] = t.messages[t.messages.length - 1].id;
    res.json({ ...view, unread: 0 });
  });
  api.post('/messages/threads/:id/messages', auth, (req, res) => {
    const t = findThread(req, res); if (!t) return;
    const msg = readMessage(req.body, req.user.username);
    if (Object.keys(msg.f).length) return fail(res, 422, 'Validation failed', { fields: msg.f });
    const m = post(t, req.user, msg.body, msg.attachments);
    res.status(201).json({ message: messageView(m), thread: listItem(t, req.user.username) });
  });
  // Body: { read: false } marks the last message unread again; anything else marks the conversation read.
  api.post('/messages/threads/:id/read', auth, (req, res) => {
    const t = findThread(req, res); if (!t) return;
    const others = t.messages.filter(m => m.from !== req.user.username);
    if ((req.body || {}).read === false && others.length) t.reads[req.user.username] = others[others.length - 1].id - 1;
    else if (t.messages.length) t.reads[req.user.username] = t.messages[t.messages.length - 1].id;
    res.json(listItem(t, req.user.username));
  });
  api.post('/messages/read-all', auth, (req, res) => {
    for (const t of myThreads(req.user)) if (t.messages.length) t.reads[req.user.username] = t.messages[t.messages.length - 1].id;
    res.json({ count: 0 });
  });
  api.patch('/messages/threads/:id', auth, (req, res) => {
    const t = findThread(req, res); if (!t) return;
    const { status } = req.body || {};
    if (!['open', 'resolved'].includes(status)) return fail(res, 422, 'status must be open or resolved');
    t.status = status;
    t.updatedAt = new Date().toISOString();
    t.messages.push({ id: db.nextMessage++, from: 'system', role: 'system', body: `${userName(req.user.username)} marked this conversation ${status === 'resolved' ? 'resolved' : 'open again'}.`, attachments: [], at: t.updatedAt });
    t.reads[req.user.username] = t.messages[t.messages.length - 1].id;
    res.json(threadView(t, req.user.username));
  });
};
