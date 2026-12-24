// SRS ACC-01 / ACC-02: guest checkout, upgrading a guest to a full account, saved addresses,
// saved cards (last 4 digits only) and the profile dashboard. Legacy memory API only.
const crypto = require('crypto');

module.exports = function registerAccountRoutes(api, { db, auth, fail, issueSession, publicUser, sendMail, COUNTRIES, EMAIL_RE, strongPassword, luhn }) {
  const addressFields = a => {
    const f = {};
    const country = COUNTRIES[a.country];
    if (!a.fullName || String(a.fullName).trim().length < 2) f.fullName = 'Full name is required';
    if (!a.line1 || !String(a.line1).trim()) f.line1 = 'Address is required';
    if (!a.city || !String(a.city).trim()) f.city = 'City is required';
    if (!country) f.country = 'Select a country';
    else if (!country.states.includes(a.state)) f.state = 'Select a state';
    if (country && !country.zip.test(a.zip || '')) f.zip = `Postal code must be ${country.zipHint}`;
    if (!/^\d{10}$/.test(a.phone || '')) f.phone = 'Phone must be 10 digits';
    if (a.label !== undefined && String(a.label).length > 30) f.label = 'Label must be 30 characters or fewer';
    return f;
  };
  const cleanAddress = (a, id) => ({
    id, label: String(a.label || 'Home').trim() || 'Home', fullName: String(a.fullName).trim(), line1: String(a.line1).trim(), line2: String(a.line2 || '').trim(),
    city: String(a.city).trim(), state: a.state, zip: String(a.zip).trim(), country: a.country, phone: a.phone
  });
  const addressesOf = u => (u.addresses = u.addresses || []);
  const cardsOf = u => (u.cards = u.cards || []);
  const brandOf = n => /^4/.test(n) ? 'Visa' : /^(5[1-5]|2[2-7])/.test(n) ? 'Mastercard' : /^3[47]/.test(n) ? 'Amex' : 'Card';

  /* ---------- ACC-01: guest checkout ---------- */
  api.post('/guest', (req, res) => {
    let username;
    do username = `guest_${crypto.randomBytes(4).toString('hex')}`; while (db.users[username]);
    db.users[username] = {
      username, password: crypto.randomUUID(), email: `${username}@guest.vortex.test`, name: 'Guest shopper', phone: '', role: 'customer',
      guest: true, locked: false, failedAttempts: 0, avatar: null, createdAt: new Date().toISOString()
    };
    res.status(201).json({ ...issueSession(username, false), user: publicUser(db.users[username]) });
  });

  // Turn the guest into a full account. Orders, cart and wishlist move with it.
  api.post('/me/upgrade', auth, (req, res) => {
    const guest = req.user;
    if (!guest.guest) return fail(res, 409, 'This is already a full account');
    const { username = '', email = guest.email, password = '', confirmPassword = '', name = '', acceptTerms } = req.body || {};
    const f = {};
    const u = String(username).toLowerCase();
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) f.username = 'Username must be 3-20 letters, numbers or _';
    else if (db.users[u]) f.username = 'Username is already taken';
    const mail = String(email || '').toLowerCase();
    if (!EMAIL_RE.test(mail) || mail.endsWith('@guest.vortex.test')) f.email = 'Enter a valid email address';
    else if (Object.values(db.users).some(x => x !== guest && x.email === mail)) f.email = 'An account with this email already exists';
    if (!String(name).trim() || String(name).trim().length < 2) f.name = 'Full name is required';
    if (!strongPassword(password)) f.password = 'Min 8 characters with upper, lower case and a number';
    if (password !== confirmPassword) f.confirmPassword = 'Passwords do not match';
    if (acceptTerms !== true) f.acceptTerms = 'You must accept the terms';
    if (Object.keys(f).length) return fail(res, /taken|already exists/.test(Object.values(f).join(' ')) ? 409 : 422, 'Validation failed', { fields: f });

    const old = guest.username;
    const user = { ...guest, username: u, email: mail, name: String(name).trim(), password };
    delete user.guest;
    delete db.users[old];
    db.users[u] = user;
    for (const o of db.orders) if (o.username === old) o.username = u;
    for (const s of Object.values(db.sessions)) if (s.username === old) s.username = u;
    for (const s of Object.values(db.mockpaySessions)) if (s.username === old) { s.username = u; if (s.idempotencyKey) s.idempotencyKey = `${u}:${s.idempotencyKey.slice(old.length + 1)}`; }
    for (const store of ['carts', 'wishlists']) if (db[store][old]) { db[store][u] = db[store][old]; delete db[store][old]; }
    for (const store of ['couponUses', 'idempotency']) {
      db[store] = Object.fromEntries(Object.entries(db[store] || {}).map(([k, v]) => [k.startsWith(`${old}:`) ? `${u}:${k.slice(old.length + 1)}` : k, v]));
    }
    sendMail(mail, 'Welcome to Vortex', `Hi ${user.name}, your account ${u} is ready. Your guest orders are in your order history.`);
    res.json(publicUser(user));
  });

  /* ---------- ACC-02: saved addresses ---------- */
  api.get('/me/addresses', auth, (req, res) => res.json(addressesOf(req.user)));
  api.post('/me/addresses', auth, (req, res) => {
    const list = addressesOf(req.user);
    if (list.length >= 5) return fail(res, 409, 'You can save up to 5 addresses');
    const f = addressFields(req.body || {});
    if (Object.keys(f).length) return fail(res, 422, 'Validation failed', { fields: f });
    const a = cleanAddress(req.body, crypto.randomUUID().slice(0, 8));
    a.isDefault = !list.length || req.body.isDefault === true;
    if (a.isDefault) list.forEach(x => (x.isDefault = false));
    list.push(a);
    res.status(201).json(a);
  });
  api.put('/me/addresses/:id', auth, (req, res) => {
    const list = addressesOf(req.user);
    const i = list.findIndex(x => x.id === req.params.id);
    if (i === -1) return fail(res, 404, 'Address not found');
    const merged = { ...list[i], ...(req.body || {}) };
    const f = addressFields(merged);
    if (Object.keys(f).length) return fail(res, 422, 'Validation failed', { fields: f });
    const a = { ...cleanAddress(merged, list[i].id), isDefault: list[i].isDefault };
    if (req.body && req.body.isDefault === true) { list.forEach(x => (x.isDefault = false)); a.isDefault = true; }
    list[i] = a;
    res.json(a);
  });
  api.delete('/me/addresses/:id', auth, (req, res) => {
    const list = addressesOf(req.user);
    const gone = list.find(x => x.id === req.params.id);
    if (!gone) return fail(res, 404, 'Address not found');
    req.user.addresses = list.filter(x => x !== gone);
    if (gone.isDefault && req.user.addresses.length) req.user.addresses[0].isDefault = true;
    res.status(204).end();
  });

  /* ---------- ACC-02: saved cards, last 4 digits only ---------- */
  api.get('/me/cards', auth, (req, res) => res.json(cardsOf(req.user)));
  api.post('/me/cards', auth, (req, res) => {
    const { cardNumber = '', expiry = '', cardName = '' } = req.body || {};
    const n = String(cardNumber).replace(/\s+/g, '');
    const f = {};
    if (!/^\d{13,19}$/.test(n) || !luhn(n)) f.cardNumber = 'Enter a valid card number';
    const m = /^(\d{2})\s*\/\s*(\d{2})$/.exec(expiry);
    if (!m || +m[1] < 1 || +m[1] > 12) f.expiry = 'Use MM/YY';
    else if (new Date(2000 + +m[2], +m[1], 1) <= new Date()) f.expiry = 'Card has expired';
    if (!String(cardName).trim()) f.cardName = 'Name on card is required';
    if (Object.keys(f).length) return fail(res, 422, 'Validation failed', { fields: f });
    res.status(201).json(saveCard(req.user, n, expiry, cardName));
  });
  api.delete('/me/cards/:id', auth, (req, res) => {
    const list = cardsOf(req.user);
    if (!list.some(c => c.id === req.params.id)) return fail(res, 404, 'Card not found');
    req.user.cards = list.filter(c => c.id !== req.params.id);
    res.status(204).end();
  });
  function saveCard(user, number, expiry, cardName) {
    const list = cardsOf(user);
    const last4 = number.slice(-4), brand = brandOf(number);
    const existing = list.find(c => c.last4 === last4 && c.brand === brand && c.expiry === expiry);
    if (existing) return existing;
    const card = { id: crypto.randomUUID().slice(0, 8), brand, last4, expiry: String(expiry).replace(/\s/g, ''), cardName: String(cardName).trim(), addedAt: new Date().toISOString() };
    list.push(card);
    return card;
  }

  /* ---------- ACC-02: dashboard ---------- */
  api.get('/me/dashboard', auth, (req, res) => {
    const u = req.user;
    const orders = db.orders.filter(o => o.username === u.username);
    const byStatus = {};
    for (const o of orders) byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    const spent = Math.round(orders.filter(o => o.status !== 'Cancelled').reduce((s, o) => s + o.total - (o.refunded || 0), 0) * 100) / 100;
    const activity = [];
    for (const o of orders) for (const h of o.history || []) activity.push({ type: 'order', at: h.at, text: `Order ${o.id} ${h.status.toLowerCase()}`, link: `/orders/${o.id}` });
    for (const r of db.reviews) if (r.username === u.username) activity.push({ type: 'review', at: r.createdAt, text: `Reviewed product #${r.productId}`, link: `/product/${r.productId}` });
    activity.sort((a, b) => b.at.localeCompare(a.at));
    res.json({
      user: publicUser(u),
      orders: { count: orders.length, spent, byStatus, lastOrderAt: orders[0] ? orders[0].createdAt : null },
      addresses: addressesOf(u).length, cards: cardsOf(u).length, wishlist: (db.wishlists[u.username] || []).length,
      recentActivity: activity.slice(0, 10)
    });
  });

  return { saveCard };
};
