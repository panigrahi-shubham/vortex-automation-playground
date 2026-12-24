// SRS Phase 3 API checks: seller products (SEL-01..03), the message center (MSG-02) and the login rate limit (DIS-01).
import type { APIRequestContext } from '@playwright/test';
import { test, expect, ShopApi } from '../support/fixtures';
import { PASSWORD, PNG_1PX, PRODUCTS, USERS, uniqueName } from '../support/test-data';

const signIn = async (request: APIRequestContext, username: string) => { const a = new ShopApi(request); await a.login(username, PASSWORD); return a; };
const sku = () => `T-${uniqueName().replace(/[^a-z0-9]/gi, '').slice(-12).toUpperCase()}`;
async function upload(a: ShopApi, name = 'photo.png', type = 'image/png', data: Buffer = PNG_1PX) {
  return a.request.post(`/api/uploads?name=${encodeURIComponent(name)}`, { headers: { ...a.headers(), 'Content-Type': type }, data });
}
/**
 * Creates a seller product. Published products need an image, so one is uploaded first.
 * These products stay in the shared catalog, so the name and description must avoid the words that the
 * search tests expect to match exactly one product (keyboard, lamp, robot, webcam).
 */
async function sellerProduct(seller: ShopApi, overrides: Record<string, unknown> = {}) {
  const image = await ShopApi.ok(await upload(seller), 201);
  const body = { name: `Test Vase ${uniqueName()}`, description: 'A small vase made for automated tests.', category: 'Home', images: [image.id], price: 40, sku: sku(), stock: 12, status: 'published', ...overrides };
  return ShopApi.ok(await seller.post('/seller/products', body), 201);
}

test.describe('SEL: sellers', () => {
  test('SEL-01 a published product with variants is in the shop on the next request; a draft is not', async ({ apiContext, api, guestApi }) => {
    const seller = await signIn(apiContext, USERS.seller);
    const name = `Low-Profile Keyboard ${uniqueName()}`;
    const p = await sellerProduct(seller, {
      name, category: 'Electronics', price: undefined, compareAtPrice: 129, cost: 54,
      options: { name: 'Switch type', values: [{ value: 'Linear', price: 99, stock: 14 }, { value: 'Clicky', price: 104, stock: 2 }] }
    });
    expect(p).toMatchObject({ status: 'published', price: 99, stock: 16, sellerId: USERS.seller, onSale: true, originalPrice: 129, margin: { percent: 45, profit: 45 } });
    expect(p.options.values.map((v: { sku: string }) => v.sku)).toEqual([`${p.sku}-LIN`, `${p.sku}-CLI`]);

    const found = await ShopApi.ok(await guestApi.get('/products', { q: name }));
    expect(found.items.map((x: { id: number }) => x.id)).toEqual([p.id]);
    expect(found.items[0]).not.toHaveProperty('cost'); // the seller's cost stays private
    expect((await guestApi.request.get(`/api/uploads/${p.images[0]}`)).status()).toBe(200); // images of live products are public

    // buying a variant uses that variant's price and stock
    const noChoice = await api.post('/cart', { productId: p.id });
    expect(noChoice.status()).toBe(422);
    expect((await noChoice.json()).fields.option).toBe('Please choose a switch type');
    const cart = await ShopApi.ok(await api.post('/cart', { productId: p.id, qty: 2, variant: { option: 'Clicky' } }), 201);
    expect(cart.items[0]).toMatchObject({ price: 104, stock: 2, variant: { option: 'Clicky' }, lineTotal: 208 });
    expect((await api.post('/cart', { productId: p.id, variant: { option: 'Clicky' } })).status()).toBe(409);

    // moving it back to draft hides it again
    await ShopApi.ok(await seller.patch(`/seller/products/${p.id}`, { status: 'draft' }));
    expect((await guestApi.get(`/products/${p.id}`)).status()).toBe(404);
    expect((await ShopApi.ok(await guestApi.get('/products', { q: name }))).total).toBe(0);
    const drafts = await ShopApi.ok(await seller.get('/seller/products', { status: 'draft', q: name }));
    expect(drafts.items.map((x: { id: number }) => x.id)).toEqual([p.id]);
  });

  test('SEL-01 publishing lists every field that needs attention', async ({ apiContext }) => {
    const seller = await signIn(apiContext, USERS.seller);
    const res = await seller.post('/seller/products', { name: 'Keyboard', status: 'published', sku: 'SL-ELE-001', price: 99, compareAtPrice: 89 });
    expect(res.status()).toBe(422);
    const body = await res.json();
    expect(body.error).toBe('5 fields need attention');
    expect(body.fields).toEqual({
      description: 'Add a description of at least 10 characters', category: 'Select a category', images: 'Add at least one image',
      compareAtPrice: 'Must be higher than the price', sku: 'SL-ELE-001 is already used by "Wireless Earbuds"'
    });
    // a draft needs only a title
    const draft = await ShopApi.ok(await seller.post('/seller/products', { name: `Draft ${uniqueName()}` }), 201);
    expect(draft).toMatchObject({ status: 'draft', readiness: { done: 2, total: 7 } });
    // images: PNG, JPG or WebP up to 5 MB
    const bmp = await upload(seller, 'scan.bmp', 'image/bmp');
    expect(bmp.status()).toBe(415);
    expect((await bmp.json()).error).toBe('scan.bmp was not added: use PNG, JPG or WebP up to 5 MB');
    expect((await upload(seller, 'huge.png', 'image/png', Buffer.alloc(5 * 1024 * 1024 + 1))).status()).toBe(413);
  });

  test('SEL-02 delete needs the SKU typed, moves to Trash for 30 days, and Undo brings back the reviews', async ({ apiContext, api, guestApi, user }) => {
    const seller = await signIn(apiContext, USERS.seller);
    const p = await sellerProduct(seller);
    await ShopApi.ok(await api.post(`/products/${p.id}/reviews`, { rating: 4, title: 'Bright enough', body: 'Lights my whole desk without glare.' }), 201);
    await api.addToCart(p.id, 1);
    expect(await ShopApi.ok(await seller.get(`/seller/products/${p.id}/impact`))).toMatchObject({ carts: 1, openOrders: 0 });

    const wrong = await seller.request.delete(`/api/seller/products/${p.id}`, { headers: seller.headers(), data: { confirm: 'nope' } });
    expect(wrong.status()).toBe(422);
    expect((await wrong.json()).error).toBe(`Type the SKU ${p.sku} to confirm`);

    const trashed = await ShopApi.ok(await seller.request.delete(`/api/seller/products/${p.id}`, { headers: seller.headers(), data: { confirm: p.sku.toLowerCase() } }));
    expect(trashed).toMatchObject({ status: 'trash', removedFromCarts: 1, product: { daysLeft: 30 } });
    expect((await guestApi.get(`/products/${p.id}`)).status()).toBe(404);
    expect((await api.cart()).items).toEqual([]);
    expect((await api.latestMail(user.email, 'An item was removed from your cart')).body).toContain(p.name);

    const restored = await ShopApi.ok(await seller.post(`/seller/products/${p.id}/restore`));
    expect(restored.status).toBe('published');
    const back = await ShopApi.ok(await guestApi.get(`/products/${p.id}`));
    expect(back).toMatchObject({ reviewCount: 1, rating: 4 });
    expect(await ShopApi.ok(await guestApi.get(`/products/${p.id}/reviews`))).toHaveLength(1);
  });

  test('SEL-02 Trash empties itself after 30 days; "delete permanently" skips Trash', async ({ apiContext }) => {
    const seller = await signIn(apiContext, USERS.seller);
    const old = await sellerProduct(seller);
    await ShopApi.ok(await seller.request.delete(`/api/seller/products/${old.id}`, { headers: seller.headers(), data: { confirm: old.sku } }));
    const in31Days = new Date(Date.now() + 31 * 24 * 3600e3).toISOString();
    const late = await seller.with({ 'x-vortex-clock': in31Days }).post(`/seller/products/${old.id}/restore`);
    expect(late.status()).toBe(410);

    const gone = await sellerProduct(seller);
    expect(await ShopApi.ok(await seller.request.delete(`/api/seller/products/${gone.id}`, { headers: seller.headers(), data: { confirm: gone.sku, permanent: true } }))).toMatchObject({ status: 'deleted' });
    expect((await seller.post(`/seller/products/${gone.id}/restore`)).status()).toBe(404);
  });

  test('SEL-03 products belong to a seller; editing another seller\'s product returns 403', async ({ apiContext, api, guestApi }) => {
    expect((await ShopApi.ok(await guestApi.get(`/products/${PRODUCTS.earbuds.id}`))).sellerId).toBe(USERS.seller);
    expect((await ShopApi.ok(await guestApi.get(`/products/${PRODUCTS.mug.id}`))).sellerId).toBe(USERS.retail);
    const [seller, other] = await Promise.all([signIn(apiContext, USERS.seller), signIn(apiContext, USERS.sellerTwo)]);
    const p = await sellerProduct(seller);
    for (const res of [
      await other.patch(`/seller/products/${p.id}`, { price: 1 }),
      await other.patch(`/seller/products/${PRODUCTS.earbuds.id}`, { price: 1 }),
      await other.request.delete(`/api/seller/products/${p.id}`, { headers: other.headers(), data: { confirm: p.sku } }),
      await other.get(`/seller/products/${p.id}`)
    ]) {
      expect(res.status()).toBe(403);
      expect((await res.json()).code).toBe('not_owner');
    }
    expect((await ShopApi.ok(await guestApi.get(`/products/${PRODUCTS.earbuds.id}`))).price).toBe(PRODUCTS.earbuds.price);
    // shoppers are not sellers
    expect((await api.get('/seller/products')).status()).toBe(403);
    expect((await api.post('/seller/products', { name: 'Nope' })).status()).toBe(403);
  });
});

test.describe('MSG-02: message center', () => {
  test('buyer and seller talk across two accounts, with unread counts and an image', async ({ apiContext, api }) => {
    const [seller, other] = await Promise.all([signIn(apiContext, USERS.seller), signIn(apiContext, USERS.sellerTwo)]);
    const t = await ShopApi.ok(await api.post('/messages/threads', { kind: 'seller', productId: PRODUCTS.earbuds.id, body: 'Do these work with a laptop?' }), 201);
    expect(t).toMatchObject({ subject: `About ${PRODUCTS.earbuds.name}`, sellerId: USERS.seller, product: { id: PRODUCTS.earbuds.id }, unread: 0 });
    expect(t.people.map((p: { role: string }) => p.role)).toEqual(['buyer', 'seller']);

    const sellerView = (await ShopApi.ok(await seller.get('/messages/threads', { filter: 'unread' }))).items.find((i: { id: string }) => i.id === t.id);
    expect(sellerView).toMatchObject({ unread: 1, counterpart: { role: 'buyer' } });
    expect((await other.get(`/messages/threads/${t.id}`)).status()).toBe(404); // another seller cannot read it

    const photo = await ShopApi.ok(await upload(seller, 'ports.png'), 201);
    const reply = await ShopApi.ok(await seller.post(`/messages/threads/${t.id}/messages`, { body: 'Yes, over Bluetooth 5.3.', attachments: [photo.id] }), 201);
    expect(reply.message).toMatchObject({ role: 'seller', attachments: [{ id: photo.id, name: 'ports.png', mime: 'image/png' }] });

    expect(await ShopApi.ok(await api.get('/messages/unread'))).toEqual({ count: 1, threads: 1 });
    expect((await api.request.get(`/api/uploads/${photo.id}`, { headers: api.headers() })).status()).toBe(200);
    expect((await other.request.get(`/api/uploads/${photo.id}`, { headers: other.headers() })).status()).toBe(404);
    const opened = await ShopApi.ok(await api.get(`/messages/threads/${t.id}`));
    expect(opened.messages.map((m: { body: string }) => m.body)).toEqual(['Do these work with a laptop?', 'Yes, over Bluetooth 5.3.']);
    expect((await ShopApi.ok(await api.get('/messages/unread'))).count).toBe(0);
    await ShopApi.ok(await api.post(`/messages/threads/${t.id}/read`, { read: false }));
    expect((await ShopApi.ok(await api.get('/messages/unread'))).count).toBe(1);
  });

  test('a support thread created from an order shows that order\'s summary', async ({ apiContext, api }) => {
    const { orders: [order] } = await ShopApi.ok(await api.post('/test/seed', { orders: [{ status: 'Shipped', items: [{ productId: 191, qty: 2 }] }] }), 201);
    const t = await ShopApi.ok(await api.post('/messages/threads', { kind: 'support', orderId: order.id, body: 'My parcel is late.' }), 201);
    expect(t.subject).toBe(`Order ${order.id}`);
    expect(t.order).toMatchObject({ id: order.id, status: 'Shipped', total: order.total, itemCount: 2, tracking: { number: order.tracking.trackingNumber } });
    expect(t.messages.map((m: { role: string }) => m.role)).toEqual(['buyer', 'system']);

    const agent = await signIn(apiContext, USERS.support);
    const queue = await ShopApi.ok(await agent.get('/messages/threads', { filter: 'support', q: order.id }));
    expect(queue.items.map((i: { id: string; unread: number }) => [i.id, i.unread])).toEqual([[t.id, 1]]);
    await ShopApi.ok(await agent.post(`/messages/threads/${t.id}/messages`, { body: 'It is with the carrier and arrives Friday.' }), 201);
    const resolved = await ShopApi.ok(await agent.patch(`/messages/threads/${t.id}`, { status: 'resolved' }));
    expect(resolved.status).toBe('resolved');

    const mine = await ShopApi.ok(await api.get('/messages/threads', { filter: 'support' }));
    expect(mine.items[0]).toMatchObject({ id: t.id, unread: 1, status: 'resolved', counterpart: { role: 'support', name: 'Priya from support' } });
    expect((await ShopApi.ok(await api.get('/messages/threads', { filter: 'sellers' }))).items).toEqual([]);
    // writing again reopens it
    await ShopApi.ok(await api.post(`/messages/threads/${t.id}/messages`, { body: 'Thanks!' }), 201);
    expect((await ShopApi.ok(await api.get(`/messages/threads/${t.id}`))).status).toBe('open');
  });

  test('messages are validated', async ({ apiContext, api }) => {
    const { orders: [order] } = await ShopApi.ok(await api.post('/test/seed', { orders: [{ items: [{ productId: PRODUCTS.mug.id, qty: 1 }] }] }), 201);
    const seller = await signIn(apiContext, USERS.seller);
    const theirs = await ShopApi.ok(await upload(seller), 201);
    const bad = await api.post('/messages/threads', { kind: 'seller', sellerId: USERS.seller, orderId: order.id, body: '', attachments: [theirs.id] });
    expect(bad.status()).toBe(422);
    expect((await bad.json()).fields).toEqual({ orderId: 'This order has nothing from that seller', attachments: 'Upload each image before attaching it' });
    const empty = await api.post('/messages/threads', { kind: 'support', body: '   ' });
    expect((await empty.json()).fields.body).toBe('Write a message or attach an image');
    expect((await seller.post('/messages/threads', { kind: 'seller', sellerId: USERS.seller, body: 'Hi me' })).status()).toBe(422);
    const agent = await signIn(apiContext, USERS.support);
    expect((await agent.post('/messages/threads', { kind: 'support', body: 'Hello' })).status()).toBe(403);
  });
});

test.describe('DIS-01: login rate limit', () => {
  test('is off by default: the existing five-strike account lock still applies', async ({ apiContext, user }) => {
    const anon = new ShopApi(apiContext);
    for (let i = 1; i <= 4; i++) expect((await anon.post('/login', { username: user.username, password: 'wrong' })).status()).toBe(401);
    expect((await anon.post('/login', { username: user.username, password: 'wrong' })).status()).toBe(423);
  });

  test('when on, the 6th attempt returns 429 with a retry time, and sign-in opens again after 5 minutes', async ({ apiContext, api, user }) => {
    await ShopApi.ok(await api.put('/me/disruptions', { loginRateLimit: true }));
    const anon = new ShopApi(apiContext);
    for (let i = 1; i <= 5; i++) {
      const res = await anon.post('/login', { username: user.username, password: 'wrong' });
      expect(res.status()).toBe(401);
      expect((await res.json()).attemptsLeft).toBe(i === 5 ? 0 : 5 - i);
    }
    const sixth = await anon.post('/login', { username: user.username, password: user.password });
    expect(sixth.status()).toBe(429);
    const body = await sixth.json();
    expect(body).toMatchObject({ code: 'login_rate_limited', error: 'Too many failed sign-in attempts. Try again in 5 minutes' });
    expect(body.retryAfterSeconds).toBeGreaterThan(290);
    expect(body.retryAfterSeconds).toBeLessThanOrEqual(300);
    expect(Number(sixth.headers()['retry-after'])).toBe(body.retryAfterSeconds);

    const later = new Date(Date.parse(body.retryAt) + 1000).toISOString();
    await ShopApi.ok(await anon.with({ 'x-vortex-clock': later }).post('/login', { username: user.username, password: user.password }));
  });

  test('the x-vortex-disrupt header turns it on for one request; Store mode never applies it', async ({ apiContext }) => {
    const name = uniqueName(); // an unknown account is limited the same way, so the limit does not reveal which accounts exist
    const anon = new ShopApi(apiContext).with({ 'x-vortex-disrupt': 'login-rate-limit' });
    for (let i = 0; i < 5; i++) expect((await anon.post('/login', { username: name, password: 'wrong' })).status()).toBe(401);
    expect((await anon.post('/login', { username: name, password: 'wrong' })).status()).toBe(429);
    expect((await anon.with({ 'x-vortex-mode': 'store' }).post('/login', { username: name, password: 'wrong' })).status()).toBe(401);
    expect((await new ShopApi(apiContext).post('/login', { username: name, password: 'wrong' })).status()).toBe(401);
  });
});
