// SRS Phase 1 API checks: Deals filter, seeded reviews, helpful votes, test cards,
// idempotent checkout, order emails, and the per-user test controls.
import { test, expect, ShopApi } from '../support/fixtures';
import { ADDRESS, PAYMENT, PRODUCTS } from '../support/test-data';

const { mug, robotKit, pragmaticTester: book, earbuds } = PRODUCTS;

test('MODE-02: onSale=true returns only sale products (Deals link)', async ({ guestApi }) => {
  const body = await ShopApi.ok(await guestApi.get('/products', { onSale: true, limit: 50 }));
  expect(body.items.length).toBeGreaterThan(0);
  for (const p of body.items) expect(p.onSale).toBe(true);
});

test('PDP-02: at least 80% of seeded products have reviews, each with verified and helpful fields', async ({ guestApi }) => {
  const { items } = await ShopApi.ok(await guestApi.get('/products', { limit: 50 }));
  const reviewed = items.filter((p: { reviewCount: number }) => p.reviewCount > 0);
  expect(reviewed.length / items.length).toBeGreaterThanOrEqual(0.8);
  const reviews = await ShopApi.ok(await guestApi.get(`/products/${robotKit.id}/reviews`));
  expect(reviews.length).toBeGreaterThan(0);
  for (const r of reviews) {
    expect(typeof r.verified).toBe('boolean');
    expect(typeof r.helpful).toBe('number');
  }
});

test.describe('PDP-02 helpful votes', () => {
  test('one vote per user; a second vote is 409', async ({ api, guestApi }) => {
    const [review] = await ShopApi.ok(await guestApi.get(`/products/${book.id}/reviews`));
    const voted = await ShopApi.ok(await api.post(`/products/${book.id}/reviews/${review.id}/helpful`));
    expect(voted.helpful).toBe(review.helpful + 1);
    const again = await api.post(`/products/${book.id}/reviews/${review.id}/helpful`);
    expect(again.status()).toBe(409);
  });

  test('voting on your own review is 403; unknown review is 404; guests get 401', async ({ api, guestApi }) => {
    const mine = await ShopApi.ok(await api.post(`/products/${mug.id}/reviews`, { rating: 4, title: 'Nice mug', body: 'Keeps coffee warm for a while.' }), 201);
    expect((await api.post(`/products/${mug.id}/reviews/${mine.id}/helpful`)).status()).toBe(403);
    expect((await api.post(`/products/${mug.id}/reviews/999999/helpful`)).status()).toBe(404);
    expect((await guestApi.post(`/products/${mug.id}/reviews/${mine.id}/helpful`)).status()).toBe(401);
  });
});

test.describe('PAY-03 test cards', () => {
  test('4000 0000 0000 3220 starts a 3-D Secure challenge', async ({ api }) => {
    await api.addToCart(mug.id);
    const res = await api.post('/checkout', { address: ADDRESS, payment: PAYMENT('4000 0000 0000 3220') });
    expect(res.status()).toBe(202);
    expect(await res.json()).toMatchObject({ status: 'requires_action' });
  });

  test('4000 0000 0000 0119 times out with 504 after 10 seconds and creates no order', async ({ api }) => {
    test.slow();
    await api.addToCart(mug.id);
    const started = Date.now();
    const res = await api.post('/checkout', { address: ADDRESS, payment: PAYMENT('4000 0000 0000 0119') });
    expect(res.status()).toBe(504);
    expect(await res.json()).toMatchObject({ code: 'network_timeout' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(9_500);
    expect(await ShopApi.ok(await api.get('/orders'))).toHaveLength(0);
  });
});

test('PAY-05: the same Idempotency-Key places one order and replays it', async ({ api }) => {
  await api.addToCart(mug.id);
  const keyed = api.with({ 'Idempotency-Key': 'srs-key-1' });
  const first = await ShopApi.ok(await keyed.post('/checkout', { address: ADDRESS, payment: PAYMENT() }), 201);
  const replay = await keyed.post('/checkout', { address: ADDRESS, payment: PAYMENT() });
  expect(replay.status()).toBe(200);
  expect(replay.headers()['idempotent-replayed']).toBe('true');
  expect((await replay.json()).id).toBe(first.id);
  expect(await ShopApi.ok(await api.get('/orders'))).toHaveLength(1);
  // a new key with an empty cart is a new attempt, not a replay
  expect((await api.with({ 'Idempotency-Key': 'srs-key-2' }).post('/checkout', { address: ADDRESS, payment: PAYMENT() })).status()).toBe(400);
});

test('ORD-01 + MSG-01: advancing an order sends an email for every status', async ({ api, user }) => {
  const order = await api.placeOrder([[earbuds.id, 1]]);
  const moved = await ShopApi.ok(await api.post(`/test/orders/${order.id}/advance`, { status: 'Delivered' }));
  expect(moved.history.map((h: { status: string }) => h.status)).toEqual(['Placed', 'Processing', 'Shipped', 'Delivered']);
  for (const subject of [`Order ${order.id} confirmed`, `Order ${order.id} has shipped`, `Order ${order.id} was delivered`]) {
    await api.latestMail(user.email, subject);
  }
});

test('ORD-01: advance validates the target status and ownership', async ({ api, apiContext }) => {
  const order = await api.placeOrder([[mug.id, 1]]);
  expect((await api.post(`/test/orders/${order.id}/advance`, { status: 'Teleported' })).status()).toBe(422);
  await ShopApi.ok(await api.post(`/test/orders/${order.id}/advance`, { status: 'Shipped' }));
  expect((await api.post(`/test/orders/${order.id}/advance`, { status: 'Processing' })).status()).toBe(409);
  const stranger = new ShopApi(apiContext);
  await stranger.createUser();
  expect((await stranger.post(`/test/orders/${order.id}/advance`)).status()).toBe(404);
});

test('TST-03: /test/seed builds a cart, coupon and orders in one call', async ({ api }) => {
  const seeded = await ShopApi.ok(await api.post('/test/seed', {
    cart: [{ productId: robotKit.id, qty: 2 }], coupon: 'save10',
    orders: [{ status: 'Shipped', items: [{ productId: book.id }] }, { items: [{ productId: mug.id, qty: 2 }] }]
  }), 201);
  expect(seeded.cart).toMatchObject({ count: 2, coupon: 'SAVE10' });
  expect(seeded.orders.map((o: { status: string }) => o.status)).toEqual(['Shipped', 'Placed']);
  expect((await api.post('/test/seed', { orders: [{ status: 'Lost' }] })).status()).toBe(422);
  expect((await api.post('/test/seed', { cart: [{ productId: 999 }] })).status()).toBe(404);
});

test("TST-04: /test/reset-me clears only the caller's data", async ({ api, apiContext }) => {
  const other = new ShopApi(apiContext);
  await other.createUser();
  const kept = await other.placeOrder([[mug.id, 1]]);
  await api.post('/test/seed', { cart: [{ productId: mug.id }], orders: [{ items: [{ productId: book.id }] }] });
  const res = await ShopApi.ok(await api.post('/test/reset-me'));
  expect(res.removed.orders).toBe(1);
  expect(await ShopApi.ok(await api.get('/orders'))).toHaveLength(0);
  expect((await api.cart()).count).toBe(0);
  const theirs = await ShopApi.ok(await other.get('/orders'));
  expect(theirs.map((o: { id: string }) => o.id)).toEqual([kept.id]);
});
