// SRS Phase 2 API checks: catalog, cart, payments, guest checkout, account, orders and the test clock.
import { test, expect, ShopApi } from '../support/fixtures';
import { ADDRESS, PAYMENT, PRODUCTS, STRONG_PASSWORD, round2, uniqueName } from '../support/test-data';

const { mug, pragmaticTester: book, earbuds } = PRODUCTS;
// Each test buys its own high-stock product from the extended catalog, so repeated runs on one server do not sell out shared items.
const ITEMS = {
  plate: { id: 83, price: 52.75 }, racket: { id: 86, price: 10.25 }, debugBook: { id: 58, price: 20.25 }, tray: { id: 123, price: 21.75 },
  candles: { id: 67, price: 32.75 }, dinos: { id: 52, price: 28.99 }, brush: { id: 95, price: 37.75 }, napkins: { id: 43, price: 83.75 }
};
const US_ADDRESS = { fullName: 'Sam Tester', phone: '5125550100', line1: '1 Congress Ave', line2: '', city: 'Austin', country: 'US', state: 'Texas', zip: '73301' };

test.describe('CAT: catalog', () => {
  test('CAT-01 has 200+ products in 8 categories, each with a brand', async ({ guestApi }) => {
    const cats = await ShopApi.ok(await guestApi.get('/categories'));
    expect(cats).toHaveLength(8);
    expect(cats.reduce((n: number, c: { count: number }) => n + c.count, 0)).toBeGreaterThanOrEqual(200);
    const page = await ShopApi.ok(await guestApi.get('/products', { category: 'Garden', limit: 50 }));
    expect(page.total).toBe(26);
    for (const p of page.items) expect(p.brand).toEqual(expect.any(String));
  });

  test('CAT-02 facet counts ignore their own selection and follow the others', async ({ guestApi }) => {
    const all = await ShopApi.ok(await guestApi.get('/products/facets'));
    const sports = await ShopApi.ok(await guestApi.get('/products/facets', { category: 'Sports' }));
    // category counts stay the same when you pick a category...
    expect(sports.category).toEqual(all.category);
    // ...but brand counts narrow to that category
    const brandTotal = sports.brand.reduce((n: number, b: { count: number }) => n + b.count, 0);
    expect(brandTotal).toBe(26);
    const pick = sports.brand[0];
    const filtered = await ShopApi.ok(await guestApi.get('/products', { category: 'Sports', brand: pick.value, limit: 50 }));
    expect(filtered.total).toBe(pick.count);
    expect(new Set(filtered.items.map((p: { brand: string }) => p.brand))).toEqual(new Set([pick.value]));
  });

  test('CAT-03 suggestions start at two characters and typos get a "did you mean"', async ({ guestApi }) => {
    expect((await ShopApi.ok(await guestApi.get('/search/suggest', { q: 'g' }))).suggestions).toEqual([]);
    const s = await ShopApi.ok(await guestApi.get('/search/suggest', { q: 'garden' }));
    expect(s.suggestions.length).toBeGreaterThan(0);
    expect(s.suggestions.length).toBeLessThanOrEqual(8);
    for (const item of s.suggestions) expect(item.name.toLowerCase()).toContain('garden');
    const typo = await ShopApi.ok(await guestApi.get('/search/suggest', { q: 'headphnes' }));
    expect(typo.suggestions).toEqual([]);
    expect(typo.didYouMean).toBe('headphones');
  });

  test('PDP-03 "customers also bought" prefers products from real orders', async ({ api, guestApi }) => {
    // a pair no other test buys: Trellis Panel (199) and Garden Twine (205)
    const before = await ShopApi.ok(await guestApi.get('/products/199/also-bought'));
    expect(before.items.length).toBeGreaterThan(0);
    await api.placeOrder([[199, 1], [205, 1]]);
    const after = await ShopApi.ok(await guestApi.get('/products/199/also-bought'));
    expect(after.items[0]).toMatchObject({ id: 205, source: 'orders' });
    expect(after.items.map((p: { id: number }) => p.id)).not.toContain(199);
  });
});

test.describe('CART: cart', () => {
  test('CART-01 save for later survives clearing the cart and moves back', async ({ api }) => {
    await api.addToCart(mug.id, 2);
    let cart = await ShopApi.ok(await api.post(`/cart/${mug.id}/save-for-later`));
    expect(cart.items).toEqual([]);
    expect(cart.saved).toEqual([expect.objectContaining({ productId: mug.id, qty: 2 })]);
    cart = await ShopApi.ok(await api.delete('/cart'));
    expect(cart.saved).toHaveLength(1);
    cart = await ShopApi.ok(await api.post(`/cart/saved/${mug.id}/move-to-cart`));
    expect(cart.items).toEqual([expect.objectContaining({ productId: mug.id, qty: 2 })]);
    expect(cart.saved).toEqual([]);
    expect((await api.delete(`/cart/saved/${mug.id}`)).status()).toBe(404);
  });

  test('CART-02 a changed price blocks checkout until the shopper accepts it', async ({ api }) => {
    await api.addToCart(ITEMS.plate.id, 1);
    let cart = await ShopApi.ok(await api.post(`/test/cart/${ITEMS.plate.id}/reprice`, { oldPrice: 10 }));
    expect(cart.priceChanges).toEqual([expect.objectContaining({ productId: ITEMS.plate.id, oldPrice: 10, newPrice: ITEMS.plate.price })]);
    const blocked = await api.post('/checkout', { address: ADDRESS, payment: PAYMENT() });
    expect(blocked.status()).toBe(409);
    expect((await blocked.json()).code).toBe('price_changed');
    cart = await ShopApi.ok(await api.post('/cart/price-changes/ack'));
    expect(cart.priceChanges).toEqual([]);
    await api.checkout();
  });

  test('CART-04 coupon rules: minimum spend, category and once per account', async ({ api }) => {
    await api.addToCart(ITEMS.racket.id, 1);
    const min = await api.post('/cart/coupon', { code: 'MIN50' });
    expect(min.status()).toBe(422);
    expect((await min.json()).error).toContain('$50');
    const cat = await api.post('/cart/coupon', { code: 'BOOKS15' });
    expect((await cat.json()).code).toBe('coupon_category');

    await api.addToCart(ITEMS.debugBook.id, 1);
    const books = await ShopApi.ok(await api.post('/cart/coupon', { code: 'BOOKS15' }));
    expect(books.discount).toBe(round2(ITEMS.debugBook.price * 0.15));

    await ShopApi.ok(await api.post('/cart/coupon', { code: 'ONCE5' }));
    await api.checkout();
    await api.addToCart(ITEMS.racket.id, 1);
    const again = await api.post('/cart/coupon', { code: 'ONCE5' });
    expect(again.status()).toBe(422);
    expect((await again.json()).code).toBe('coupon_used');
  });
});

test.describe('PAY / ACC: payments and accounts', () => {
  test('PAY-02 wallet, UPI and cash on delivery, with their rules', async ({ api }) => {
    await api.addToCart(ITEMS.tray.id, 1);
    const upiUS = await api.post('/checkout', { address: US_ADDRESS, payment: { method: 'upi', upiId: 'sam@bank' } });
    expect((await upiUS.json()).fields.upiId).toContain('India');
    const declined = await api.post('/checkout', { address: ADDRESS, payment: { method: 'wallet', walletEmail: 'declined@vortexpay.test' } });
    expect(declined.status()).toBe(402);
    const upi = await ShopApi.ok(await api.post('/checkout', { address: ADDRESS, payment: { method: 'upi', upiId: 'rupesh@okbank' } }), 201);
    expect(upi.payment).toEqual({ method: 'upi', brand: 'UPI', upiId: 'rupesh@okbank' });

    await api.addToCart(earbuds.id, 10); // $599.90, over the cash-on-delivery limit
    const cod = await api.post('/checkout', { address: ADDRESS, payment: { method: 'cod' } });
    expect((await cod.json()).fields.method).toContain('$500');
    await ShopApi.ok(await api.patch(`/cart/${earbuds.id}`, { qty: 1 }));
    const ok = await ShopApi.ok(await api.post('/checkout', { address: ADDRESS, payment: { method: 'cod' } }), 201);
    expect(ok.payment).toMatchObject({ method: 'cod', dueOnDelivery: true });
  });

  test('ACC-01 a guest checks out, then turns the order into an account', async ({ guestApi, apiContext }) => {
    const { token, user } = await ShopApi.ok(await guestApi.post('/guest'), 201);
    expect(user.guest).toBe(true);
    const guest = new ShopApi(apiContext, token);
    await guest.addToCart(ITEMS.candles.id, 1);
    const noEmail = await guest.post('/checkout', { address: ADDRESS, payment: PAYMENT() });
    expect((await noEmail.json()).fields.email).toBeDefined();
    const email = `${uniqueName('g')}@example.test`;
    const order = await ShopApi.ok(await guest.post('/checkout', { address: { ...ADDRESS, email }, payment: PAYMENT() }), 201);
    expect(order.guest).toBe(true);
    await guest.latestMail(email, `Order ${order.id} confirmed`);

    const username = uniqueName('up');
    const upgraded = await ShopApi.ok(await guest.post('/me/upgrade', { username, email, name: 'Guest Turned Member', password: STRONG_PASSWORD, confirmPassword: STRONG_PASSWORD, acceptTerms: true }));
    expect(upgraded).toMatchObject({ username, email });
    expect(upgraded.guest).toBeUndefined();
    const member = new ShopApi(apiContext);
    await member.login(username, STRONG_PASSWORD);
    expect((await ShopApi.ok(await member.get('/orders'))).map((o: { id: string }) => o.id)).toEqual([order.id]);
  });

  test('ACC-02 addresses CRUD, saved cards keep the last 4 digits only, dashboard stats', async ({ api }) => {
    const bad = await api.post('/me/addresses', { ...ADDRESS, zip: '12' });
    expect((await bad.json()).fields.zip).toBeDefined();
    const home = await ShopApi.ok(await api.post('/me/addresses', { ...ADDRESS, label: 'Home' }), 201);
    const work = await ShopApi.ok(await api.post('/me/addresses', { ...US_ADDRESS, label: 'Work' }), 201);
    expect(home.isDefault).toBe(true);
    expect(work.isDefault).toBe(false);
    await ShopApi.ok(await api.put(`/me/addresses/${work.id}`, { isDefault: true, city: 'Dallas' }));
    let list = await ShopApi.ok(await api.get('/me/addresses'));
    expect(list.find((a: { id: string }) => a.id === work.id)).toMatchObject({ isDefault: true, city: 'Dallas' });
    await ShopApi.ok(await api.delete(`/me/addresses/${work.id}`), 204);
    list = await ShopApi.ok(await api.get('/me/addresses'));
    expect(list).toEqual([expect.objectContaining({ id: home.id, isDefault: true })]);

    await api.addToCart(ITEMS.dinos.id, 1);
    await ShopApi.ok(await api.post('/checkout', { address: ADDRESS, payment: { ...PAYMENT(), saveCard: true } }), 201);
    const cards = await ShopApi.ok(await api.get('/me/cards'));
    expect(cards).toEqual([expect.objectContaining({ brand: 'Visa', last4: '4242', expiry: '12/30' })]);
    expect(JSON.stringify(cards)).not.toContain('4242424242424242');

    const dash = await ShopApi.ok(await api.get('/me/dashboard'));
    expect(dash.orders).toMatchObject({ count: 1, byStatus: { Placed: 1 } });
    expect(dash).toMatchObject({ addresses: 1, cards: 1 });
    expect(dash.recentActivity[0].text).toContain('placed');
  });
});

test.describe('ORD / TST: orders', () => {
  test('ORD-02 shipped orders get a carrier, tracking number and events', async ({ api }) => {
    const { orders: [o] } = await ShopApi.ok(await api.post('/test/seed', { orders: [{ status: 'Shipped', items: [{ productId: ITEMS.brush.id, qty: 1 }] }] }), 201);
    expect(o.tracking).toEqual({ carrier: expect.any(String), trackingNumber: expect.stringMatching(/^VX\d{10}$/) });
    const now = await ShopApi.ok(await api.get(`/orders/${o.id}/tracking`));
    expect(now.events.map((e: { description: string }) => e.description)).not.toContain('Out for delivery');
    // the clock header shows the parcel a day later
    const later = await ShopApi.ok(await api.with({ 'x-vortex-clock': new Date(Date.now() + 86400e3).toISOString() }).get(`/orders/${o.id}/tracking`));
    expect(later.events[0].description).toBe('Out for delivery');
  });

  test('ORD-03 cancel part of an order before it ships, with a refund', async ({ api }) => {
    const o = await api.placeOrder([[ITEMS.napkins.id, 3], [ITEMS.debugBook.id, 1]]);
    const { order, refund } = await ShopApi.ok(await api.post(`/orders/${o.id}/cancel-items`, { items: [{ lineId: String(ITEMS.napkins.id), qty: 2 }] }));
    expect(refund).toMatchObject({ type: 'cancellation', amount: round2(round2(ITEMS.napkins.price * 1.08) * 2) });
    expect(order.status).toBe('Placed');
    expect(order.items.find((i: { productId: number }) => i.productId === ITEMS.napkins.id).cancelledQty).toBe(2);
    expect((await api.post(`/orders/${o.id}/cancel-items`, { items: [{ lineId: String(ITEMS.napkins.id), qty: 2 }] })).status()).toBe(422);
    // cancelling everything left turns it into a cancelled order
    const rest = await ShopApi.ok(await api.post(`/orders/${o.id}/cancel-items`, { items: [{ lineId: String(ITEMS.napkins.id), qty: 1 }, { lineId: String(ITEMS.debugBook.id), qty: 1 }] }));
    expect(rest.order.status).toBe('Cancelled');
    expect((await api.post(`/orders/${o.id}/cancel-items`, { items: [{ lineId: String(ITEMS.napkins.id), qty: 1 }] })).status()).toBe(409);
  });

  test('ORD-04 returns: requested, approved, refunded; closed after 30 days (TST-05 clock)', async ({ api }) => {
    const { orders: [o] } = await ShopApi.ok(await api.post('/test/seed', { orders: [{ status: 'Delivered', items: [{ productId: ITEMS.debugBook.id, qty: 2 }] }] }), 201);
    const noReason = await api.post(`/orders/${o.id}/returns`, { items: [{ lineId: String(ITEMS.debugBook.id), qty: 1 }] });
    expect((await noReason.json()).fields.reason).toBeDefined();
    const ret = await ShopApi.ok(await api.post(`/orders/${o.id}/returns`, { items: [{ lineId: String(ITEMS.debugBook.id), qty: 1 }], reason: 'Arrived damaged' }), 201);
    expect(ret).toMatchObject({ status: 'Requested', amount: round2(ITEMS.debugBook.price * 1.08) });
    expect((await ShopApi.ok(await api.post(`/test/returns/${ret.id}/advance`))).status).toBe('Approved');
    expect((await ShopApi.ok(await api.post(`/test/returns/${ret.id}/advance`))).status).toBe('Refunded');
    const order = await ShopApi.ok(await api.get(`/orders/${o.id}`));
    expect(order.refunded).toBe(ret.amount);
    await api.latestMail((await ShopApi.ok(await api.get('/me'))).email, `Return ${ret.id} refunded`);

    await ShopApi.ok(await api.post('/test/clock', { advanceDays: 31 }));
    expect((await ShopApi.ok(await api.get(`/orders/${o.id}/returns`))).eligible).toBe(false);
    const late = await api.post(`/orders/${o.id}/returns`, { items: [{ lineId: String(ITEMS.debugBook.id), qty: 1 }], reason: 'Changed my mind' });
    expect((await late.json()).code).toBe('return_window_closed');
    await ShopApi.ok(await api.delete('/test/clock'));
    expect((await ShopApi.ok(await api.get(`/orders/${o.id}/returns`))).eligible).toBe(true);
  });
});
