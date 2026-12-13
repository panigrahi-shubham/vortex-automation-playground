// SRS SEL-01 / SEL-02 / SEL-03: seller accounts add products (images, pricing, one option with variants,
// draft or published), delete them through Trash with a 30-day undo, and can only change their own products.
// Legacy memory API only. Published products live in db.products, so every shop route already sees them;
// drafts and trashed products live in db.hiddenProducts and never reach the shop, cart or search.
const crypto = require('crypto');
const express = require('express');

const TRASH_DAYS = 30;
const DAY = 24 * 3600e3;
const MAX_IMAGES = 8;
const MAX_UPLOAD = 5 * 1024 * 1024;
const UPLOAD_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const SKU_RE = /^[A-Z0-9][A-Z0-9-]{2,23}$/;
const r2 = n => Math.round(n * 100) / 100;
const costs = new WeakMap(); // cost per item is the seller's own business: kept off the public product

module.exports = function registerSellerRoutes(api, { db, auth, fail, SELLERS, CATEGORIES, sendMail, recomputeRatings, nowOf }) {
  const statusOf = p => p.status || 'published';
  const allProducts = () => [...db.products, ...db.hiddenProducts];
  const sellerName = id => (SELLERS[id] && SELLERS[id].name) || (db.users[id] && db.users[id].name) || id;
  const isSeller = u => u && u.role === 'seller';

  function seller(req, res, next) {
    if (!isSeller(req.user)) return fail(res, 403, 'A seller account is required');
    next();
  }
  /** The product by id when it belongs to the caller: 404 when it does not exist, 403 when another seller owns it. */
  function own(req, res) {
    if (!/^\d+$/.test(req.params.id)) { fail(res, 400, 'Product id must be numeric'); return null; }
    const p = allProducts().find(x => x.id === +req.params.id);
    if (!p || (statusOf(p) === 'deleted')) { fail(res, 404, 'Product not found'); return null; }
    if (p.sellerId !== req.user.username) { fail(res, 403, 'You can only change your own products', { code: 'not_owner' }); return null; }
    return p;
  }
  /** Moves the product between the public catalog and the hidden list to match its status. */
  function place(p) {
    db.products = db.products.filter(x => x !== p);
    db.hiddenProducts = db.hiddenProducts.filter(x => x !== p);
    if (statusOf(p) === 'published') { db.products.push(p); db.products.sort((a, b) => a.id - b.id); }
    else db.hiddenProducts.push(p);
  }
  const expired = (p, now) => statusOf(p) === 'trash' && now - Date.parse(p.trashedAt) > TRASH_DAYS * DAY;
  /** Trashed products older than 30 days (real time) are deleted for good, with their reviews and images. */
  function purgeTrash() {
    for (const p of [...db.hiddenProducts]) if (expired(p, Date.now())) removeForever(p);
  }
  function removeForever(p) {
    db.hiddenProducts = db.hiddenProducts.filter(x => x !== p);
    db.products = db.products.filter(x => x !== p);
    db.reviews = db.reviews.filter(r => r.productId !== p.id);
    for (const id of p.images || []) delete db.uploads[id];
  }

  /* ---------------- uploads: product images and message attachments ---------------- */
  // Body: the raw file, Content-Type image/png | image/jpeg | image/webp, at most 5 MB; ?name= the file name.
  api.post('/uploads', auth, express.raw({ type: () => true, limit: '5mb' }), (req, res) => {
    const mime = (req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const name = String(req.query.name || 'image').slice(0, 120);
    if (!UPLOAD_TYPES.includes(mime)) return fail(res, 415, `${name} was not added: use PNG, JPG or WebP up to 5 MB`, { code: 'unsupported_type' });
    const buf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buf || !buf.byteLength) return fail(res, 400, 'Empty file');
    if (buf.byteLength > MAX_UPLOAD) return fail(res, 413, `${name} was not added: use PNG, JPG or WebP up to 5 MB`);
    const id = crypto.randomUUID();
    db.uploads[id] = { id, owner: req.user.username, name, mime, size: buf.byteLength, buf: Buffer.from(buf), createdAt: new Date().toISOString() };
    res.status(201).json(uploadView(db.uploads[id]));
  });
  const uploadView = u => ({ id: u.id, name: u.name, mime: u.mime, size: u.size, url: `/api/uploads/${u.id}` });
  /** Images of published products are public; anything else only for its owner, the product's seller or the thread's people. */
  function canRead(u, user) {
    if (db.products.some(p => (p.images || []).includes(u.id))) return true;
    if (!user) return false;
    if (u.owner === user.username) return true;
    if (db.hiddenProducts.some(p => p.sellerId === user.username && (p.images || []).includes(u.id))) return true;
    return db.threads.some(t => t.messages.some(m => (m.attachments || []).some(a => a.id === u.id)) && canSeeThread(t, user));
  }
  api.get('/uploads/:id', (req, res) => {
    const u = db.uploads[req.params.id];
    const s = db.sessions[(req.get('authorization') || '').replace(/^Bearer\s+/i, '')];
    const user = s && Date.now() <= s.expiresAt ? db.users[s.username] : null;
    if (!u || !canRead(u, user)) return fail(res, 404, 'File not found');
    res.set({ 'Content-Type': u.mime, 'Cache-Control': 'private, max-age=300', 'Content-Disposition': `inline; filename="${u.name.replace(/[^\w.-]/g, '_')}"` });
    res.send(u.buf);
  });
  // Shared with the message center (srs-message-routes.js).
  function canSeeThread(t, user) {
    if (!user) return false;
    if (t.buyer === user.username) return true;
    if (t.kind === 'seller') return t.sellerId === user.username;
    return user.role === 'support' || user.role === 'admin';
  }

  /* ---------------- sellers ---------------- */
  api.get('/sellers', (req, res) => res.json(Object.entries(SELLERS).map(([id, v]) => ({ id, name: v.name, initials: v.initials, products: db.products.filter(p => p.sellerId === id).length }))));
  api.get('/sellers/:id', (req, res) => {
    const s = SELLERS[req.params.id];
    if (!s) return fail(res, 404, 'Seller not found');
    res.json({ id: req.params.id, name: s.name, initials: s.initials, products: db.products.filter(p => p.sellerId === req.params.id).length });
  });

  /* ---------------- product validation ---------------- */
  const money = v => (v === '' || v === null || v === undefined ? undefined : typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, '')));
  /**
   * Checks a seller product. Drafts need only a title, and anything they include must be valid;
   * publishing also needs a category, a description, an image, a price, stock and a unique SKU.
   */
  function check(b, { publish, selfId, owner }) {
    const f = {};
    const name = String(b.name || '').trim();
    if (name.length < 3 || name.length > 120) f.name = 'Product title must be 3-120 characters';
    const description = String(b.description || '').trim();
    if (description.length > 2000) f.description = 'Description must be 2,000 characters or fewer';
    else if (publish && description.length < 10) f.description = 'Add a description of at least 10 characters';
    if (b.category ? !CATEGORIES.includes(b.category) : publish) f.category = 'Select a category';
    const images = Array.isArray(b.images) ? b.images : [];
    if (images.length > MAX_IMAGES) f.images = `Add at most ${MAX_IMAGES} images`;
    else if (images.some(id => !db.uploads[id] || db.uploads[id].owner !== owner)) f.images = 'Upload each image before adding it';
    else if (publish && !images.length) f.images = 'Add at least one image';
    const hasOptions = !!(b.options && Array.isArray(b.options.values) && b.options.values.length);
    const compareAt = money(b.compareAtPrice), cost = money(b.cost);
    let price = money(b.price);
    if (hasOptions) price = Math.min(...b.options.values.map(v => money(v && v.price)).filter(n => n > 0)); // the lowest variant price
    else if (price === undefined ? publish : !(price > 0 && price <= 100000)) f.price = 'Price must be between $0.01 and $100,000';
    if (compareAt !== undefined && !(compareAt > 0)) f.compareAtPrice = 'Compare-at price must be a positive amount';
    else if (compareAt !== undefined && price > 0 && price !== Infinity && compareAt <= price) f.compareAtPrice = 'Must be higher than the price';
    if (cost !== undefined && !(cost >= 0)) f.cost = 'Cost must be 0 or more';
    const sku = String(b.sku || '').trim().toUpperCase();
    if (!sku) { if (publish) f.sku = 'SKU is required'; }
    else if (!SKU_RE.test(sku)) f.sku = 'Use 3-24 capital letters, numbers or dashes';
    else {
      const clash = allProducts().find(p => p.id !== selfId && (p.sku === sku || (p.options && p.options.values.some(v => v.sku === sku))));
      if (clash) f.sku = `${sku} is already used by "${clash.name}"`;
    }
    const lowStockAt = b.lowStockAt === undefined || b.lowStockAt === '' ? 5 : Number(b.lowStockAt);
    if (!Number.isInteger(lowStockAt) || lowStockAt < 0 || lowStockAt > 999) f.lowStockAt = 'Low-stock alert must be a whole number from 0 to 999';
    let options = null;
    if (hasOptions) {
      const optName = String(b.options.name || '').trim();
      const values = b.options.values.map(v => ({ value: String((v && v.value) || '').trim(), price: money(v && v.price), stock: Number(v && v.stock), sku: String((v && v.sku) || '').trim().toUpperCase() }));
      const seen = new Set();
      if (!optName || optName.length > 30) f.options = 'Name the option, for example Size or Colour';
      else if (values.length > 10) f.options = 'Add at most 10 values';
      else if (values.some(v => !v.value || v.value.length > 30)) f.options = 'Each value needs a name of up to 30 characters';
      else if (values.some(v => seen.has(v.value.toLowerCase()) || !seen.add(v.value.toLowerCase()))) f.options = 'Values must be different';
      else if (values.some(v => !(v.price > 0))) f.options = 'Each variant needs a price';
      else if (values.some(v => !Number.isInteger(v.stock) || v.stock < 0)) f.options = 'Each variant needs a whole-number stock of 0 or more';
      else {
        options = { name: optName, values: values.map(v => ({ value: v.value, price: r2(v.price), stock: v.stock, sku: v.sku || (sku ? `${sku}-${v.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3)}` : '') })) };
      }
    }
    let stock = b.stock === undefined || b.stock === '' ? 0 : Number(b.stock);
    if (!options && (!Number.isInteger(stock) || stock < 0 || stock > 100000)) f.stock = 'Stock must be a whole number of 0 or more';
    if (options) stock = options.values.reduce((s, v) => s + v.stock, 0);
    return {
      fields: f,
      value: {
        name, description, category: b.category || null, brand: String(b.brand || '').trim().slice(0, 40) || null, images,
        price: options ? Math.min(...options.values.map(v => v.price)) : price === undefined ? null : r2(price),
        compareAtPrice: compareAt === undefined ? null : r2(compareAt), cost: cost === undefined ? null : r2(cost),
        sku: sku || null, lowStockAt, stock, options
      }
    };
  }
  const readiness = p => {
    const items = [
      ['details', 'Title and description', p.name && p.name.length >= 3 && p.description && p.description.length >= 10],
      ['category', 'Category', !!p.category],
      ['image', 'At least one image', (p.images || []).length > 0],
      ['price', 'Price', p.price > 0],
      ['stock', 'Variants with stock', p.stock > 0],
      ['sku', 'Unique SKU', !!p.sku],
      ['compareAt', 'Valid compare-at price', !p.compareAtPrice || p.compareAtPrice > p.price]
    ];
    return { done: items.filter(i => i[2]).length, total: items.length, items: items.map(([id, label, ok]) => ({ id, label, ok: !!ok })) };
  };
  /** What a seller sees: the shop fields plus status, cost, low-stock alert and readiness. */
  const sellerView = (p, now) => {
    const cost = costs.get(p) ?? null;
    const view = { ...p, cost, margin: cost !== null && p.price > 0 ? { percent: Math.round((1 - cost / p.price) * 100), profit: r2(p.price - cost) } : null, status: statusOf(p), imageUrls: (p.images || []).map(id => `/api/uploads/${id}`), readiness: readiness(p) };
    if (p.trashedAt) view.purgeAt = new Date(Date.parse(p.trashedAt) + TRASH_DAYS * DAY).toISOString();
    if (p.trashedAt) view.daysLeft = Math.max(0, Math.ceil((Date.parse(view.purgeAt) - now) / DAY));
    return view;
  };
  function apply(p, v, status) {
    Object.assign(p, {
      name: v.name, description: v.description, category: v.category, brand: v.brand || sellerName(p.sellerId),
      images: v.images, image: v.images.length ? `/api/uploads/${v.images[0]}` : null,
      price: v.price, originalPrice: v.compareAtPrice || undefined, onSale: !!v.compareAtPrice, compareAtPrice: v.compareAtPrice,
      sku: v.sku || p.sku, lowStockAt: v.lowStockAt, stock: v.stock, options: v.options, status, updatedAt: new Date().toISOString()
    });
    if (!p.originalPrice) delete p.originalPrice;
    costs.set(p, v.cost);
  }

  /* ---------------- seller products ---------------- */
  api.get('/seller/products', auth, seller, (req, res) => {
    const now = nowOf(req);
    purgeTrash();
    const mine = allProducts().filter(p => p.sellerId === req.user.username);
    const counts = { all: 0, published: 0, draft: 0, trash: 0, lowStock: 0 };
    for (const p of mine) {
      const s = statusOf(p);
      counts[s]++;
      if (s !== 'trash') counts.all++;
      if (s === 'published' && p.stock <= (p.lowStockAt ?? 5)) counts.lowStock++;
    }
    const status = String(req.query.status || 'all');
    if (!['all', 'published', 'draft', 'trash'].includes(status)) return fail(res, 400, 'status must be one of: all, published, draft, trash');
    const q = String(req.query.q || '').trim().toLowerCase();
    const items = mine.filter(p => (status === 'all' ? statusOf(p) !== 'trash' : statusOf(p) === status) && (!q || p.name.toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q)))
      .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt) || b.id - a.id);
    res.json({ seller: { id: req.user.username, name: sellerName(req.user.username) }, counts, items: items.map(p => sellerView(p, now)) });
  });
  api.get('/seller/products/:id', auth, seller, (req, res) => { const p = own(req, res); if (p) res.json(sellerView(p, nowOf(req))); });

  api.post('/seller/products', auth, seller, (req, res) => {
    const b = req.body || {};
    const status = b.status === 'published' ? 'published' : 'draft';
    const { fields, value } = check(b, { publish: status === 'published', owner: req.user.username });
    if (Object.keys(fields).length) return fail(res, 422, `${Object.keys(fields).length === 1 ? '1 field needs' : `${Object.keys(fields).length} fields need`} attention`, { fields });
    const id = db.nextProduct++;
    const p = { id, sku: value.sku, name: value.name, category: value.category, rating: 0, reviewCount: 0, createdAt: new Date().toISOString(), variants: null, sellerId: req.user.username };
    apply(p, value, status);
    if (!p.sku) p.sku = `DRAFT-${id}`;
    place(p);
    res.status(201).json(sellerView(p, nowOf(req)));
  });

  api.patch('/seller/products/:id', auth, seller, (req, res) => {
    const p = own(req, res); if (!p) return;
    if (statusOf(p) === 'trash') return fail(res, 409, 'Restore this product from Trash before editing it');
    const b = req.body || {};
    const status = b.status === undefined ? statusOf(p) : b.status;
    if (!['draft', 'published'].includes(status)) return fail(res, 422, 'status must be draft or published');
    const current = {
      name: p.name, description: p.description, category: p.category, brand: p.brand, images: p.images || [], price: p.options ? undefined : p.price,
      compareAtPrice: p.compareAtPrice ?? undefined, cost: costs.get(p) ?? undefined, sku: /^DRAFT-/.test(p.sku) ? '' : p.sku, lowStockAt: p.lowStockAt, stock: p.stock, options: p.options
    };
    const merged = { ...current, ...b };
    if (b.options === null) merged.options = null;
    const { fields, value } = check(merged, { publish: status === 'published', selfId: p.id, owner: req.user.username });
    if (Object.keys(fields).length) return fail(res, 422, `${Object.keys(fields).length === 1 ? '1 field needs' : `${Object.keys(fields).length} fields need`} attention`, { fields });
    apply(p, value, status);
    place(p);
    res.json(sellerView(p, nowOf(req)));
  });

  /** Who is affected by deleting the product: shoppers with it in their cart and open orders that include it. */
  function impact(p) {
    const carts = Object.entries(db.carts).filter(([, c]) => c.items.some(i => i.productId === p.id)).map(([u]) => u);
    const saved = Object.entries(db.carts).filter(([, c]) => (c.saved || []).some(i => i.productId === p.id)).map(([u]) => u);
    const wishlists = Object.entries(db.wishlists).filter(([, l]) => l.includes(p.id)).map(([u]) => u);
    const openOrders = db.orders.filter(o => ['Placed', 'Processing'].includes(o.status) && o.items.some(i => i.productId === p.id)).length;
    return { carts, saved, wishlists, openOrders };
  }
  api.get('/seller/products/:id/impact', auth, seller, (req, res) => {
    const p = own(req, res); if (!p) return;
    const i = impact(p);
    res.json({ productId: p.id, sku: p.sku, carts: i.carts.length, savedForLater: i.saved.length, wishlists: i.wishlists.length, openOrders: i.openOrders });
  });

  // SRS SEL-02: Body { confirm: '<the SKU>', permanent?: true }. Without permanent the product goes to Trash for 30 days.
  api.delete('/seller/products/:id', auth, seller, (req, res) => {
    const p = own(req, res); if (!p) return;
    const { confirm, permanent } = req.body || {};
    if (String(confirm || '').trim().toUpperCase() !== p.sku) return fail(res, 422, `Type the SKU ${p.sku} to confirm`, { fields: { confirm: `Type ${p.sku} to confirm` } });
    if (statusOf(p) === 'trash' && !permanent) return fail(res, 409, 'This product is already in Trash');
    const affected = impact(p);
    for (const c of Object.values(db.carts)) { c.items = c.items.filter(i => i.productId !== p.id); c.saved = (c.saved || []).filter(i => i.productId !== p.id); }
    for (const u of Object.keys(db.wishlists)) db.wishlists[u] = db.wishlists[u].filter(id => id !== p.id);
    for (const u of new Set([...affected.carts, ...affected.saved])) {
      const user = db.users[u];
      if (user && user.email) sendMail(user.email, 'An item was removed from your cart', `${p.name} is no longer sold, so we removed it from your cart. Nothing was charged.`);
    }
    const result = { productId: p.id, removedFromCarts: affected.carts.length, removedFromSaved: affected.saved.length, openOrders: affected.openOrders };
    if (permanent) {
      removeForever(p);
      return res.json({ ...result, status: 'deleted' });
    }
    p.statusBeforeTrash = statusOf(p);
    p.status = 'trash';
    p.trashedAt = new Date(nowOf(req)).toISOString();
    place(p);
    res.json({ ...result, status: 'trash', product: sellerView(p, nowOf(req)) });
  });

  // Undo: back to the status it had before, with its reviews (they are never removed while in Trash).
  api.post('/seller/products/:id/restore', auth, seller, (req, res) => {
    // The test clock (TST-05) decides only for the product asked about, so it never empties anyone else's Trash.
    const now = nowOf(req);
    purgeTrash();
    const p = own(req, res); if (!p) return;
    if (expired(p, now)) { removeForever(p); return fail(res, 410, 'This product was in Trash for more than 30 days and has been deleted'); }
    if (statusOf(p) !== 'trash') return fail(res, 409, 'This product is not in Trash');
    p.status = p.statusBeforeTrash || 'draft';
    delete p.statusBeforeTrash; delete p.trashedAt;
    p.updatedAt = new Date().toISOString();
    place(p);
    recomputeRatings();
    res.json(sellerView(p, now));
  });

  // Orders that include the seller's products, with only the seller's lines.
  api.get('/seller/orders', auth, seller, (req, res) => {
    const ids = new Set(allProducts().filter(p => p.sellerId === req.user.username).map(p => p.id));
    res.json(db.orders.filter(o => o.items.some(i => ids.has(i.productId))).slice(0, 50).map(o => ({
      id: o.id, status: o.status, createdAt: o.createdAt, buyer: o.address && o.address.fullName,
      items: o.items.filter(i => ids.has(i.productId)).map(i => ({ productId: i.productId, name: i.name, qty: i.qty, price: i.price, variant: i.variant }))
    })));
  });

  return { canSeeThread, uploadView, sellerName, statusOf, allProducts };
};
