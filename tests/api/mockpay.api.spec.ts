import { createHmac } from 'node:crypto';
import { test, expect, ShopApi } from '../support/fixtures';
import { ADDRESS, CARDS, PRODUCTS, uniqueName } from '../support/test-data';

const SECRET = 'mockpay-practice-secret';
const sign = (raw: string, secret = SECRET, timestamp = Math.floor(Date.now() / 1000)) =>
  `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex')}`;
const card = (cardNumber: string) => ({ method: 'card', cardNumber, expiry: '12/30', cvv: '123' });

async function startPayment(api: ShopApi, productId: number = PRODUCTS.mug.id) {
  await api.addToCart(productId, 1);
  const body = await ShopApi.ok(await api.post('/checkout', { address: ADDRESS, payment: { method: 'gateway' } }), 202);
  expect(body).toMatchObject({ status: 'requires_redirect', redirectUrl: `/mockpay/${body.sessionId}` });
  return body.sessionId as string;
}
const payment = async (api: ShopApi, id: string) => ShopApi.ok(await api.get(`/payments/${id}`));
const orders = async (api: ShopApi): Promise<Array<{ id: string }>> => {
  const body = await ShopApi.ok(await api.get('/orders'));
  return Array.isArray(body) ? body : body.items ?? body.orders;
};
const settled = (api: ShopApi, id: string, status: string) =>
  expect.poll(async () => (await payment(api, id)).status, { timeout: 8000 }).toBe(status);

test.describe('MockPay hosted payments', () => {
  test('the webhook creates the order, and sending it again changes nothing', async ({ api }) => {
    const id = await startPayment(api);
    expect(await orders(api)).toHaveLength(0);
    await ShopApi.ok(await api.post(`/mockpay/sessions/${id}/pay`, card(CARDS.success)));
    await settled(api, id, 'paid');

    const { orderId } = await payment(api, id);
    const order = await ShopApi.ok(await api.get(`/orders/${orderId}`));
    expect(order.payment).toMatchObject({ method: 'gateway', brand: 'MockPay', account: 'Visa ending in 4242', sessionId: id });
    expect((await api.cart()).count).toBe(0);

    const again = await ShopApi.ok(await api.post(`/payments/${id}/webhooks/resend`));
    expect(again.response).toEqual({ received: true, duplicate: true });
    expect(await orders(api)).toHaveLength(1);
    expect(await ShopApi.ok(await api.get(`/payments/${id}/webhooks`))).toHaveLength(2);
  });

  test('webhooks need a valid, recent signature and the right amount', async ({ api, apiContext }) => {
    const id = await startPayment(api);
    const { amount } = await payment(api, id);
    const event = (data: object = {}) =>
      JSON.stringify({ id: uniqueName('evt'), type: 'payment.succeeded', data: { sessionId: id, amount, ...data } });
    const send = (raw: string, signature?: string) =>
      apiContext.post('/api/mockpay/webhook', {
        headers: { 'Content-Type': 'application/json', ...(signature ? { 'MockPay-Signature': signature } : {}) },
        data: Buffer.from(raw),
      });

    const raw = event();
    expect((await send(raw)).status(), 'no signature').toBe(400);
    expect((await send(raw, sign(raw, 'wrong-secret'))).status(), 'wrong secret').toBe(400);
    expect((await send(raw.replace('succeeded', 'cancelled'), sign(raw))).status(), 'changed body').toBe(400);
    expect((await send(raw, sign(raw, SECRET, Math.floor(Date.now() / 1000) - 600))).status(), 'old').toBe(400);
    const wrongAmount = event({ amount: 0.01 });
    expect((await send(wrongAmount, sign(wrongAmount))).status(), 'wrong amount').toBe(422);
    expect((await payment(api, id)).status).toBe('open');

    expect((await send(raw, sign(raw))).status(), 'valid').toBe(200);
    expect((await payment(api, id)).status).toBe('paid');
  });

  test('declines allow three tries, then the payment fails and the cart stays', async ({ api }) => {
    const id = await startPayment(api);
    const pay = (number: string) => api.post(`/mockpay/sessions/${id}/pay`, card(number));
    const first = await pay(CARDS.declined);
    expect(first.status()).toBe(402);
    expect(await first.json()).toMatchObject({ attemptsLeft: 2 });
    expect((await pay(CARDS.insufficientFunds)).status()).toBe(402);
    expect(await (await pay(CARDS.declined)).json()).toMatchObject({ attemptsLeft: 0, returnUrl: `/checkout/return?session=${id}` });
    expect((await payment(api, id)).status).toBe('failed');
    expect((await pay(CARDS.success)).status(), 'closed payments cannot be paid').toBe(409);
    expect((await api.cart()).count).toBe(1);
    expect(await orders(api)).toHaveLength(0);
  });

  test('unlisted card numbers are refused, so a real card is never accepted', async ({ api }) => {
    const id = await startPayment(api);
    const res = await api.post(`/mockpay/sessions/${id}/pay`, card('4111 1111 1111 1111'));
    expect(res.status()).toBe(422);
    expect((await res.json()).fields.cardNumber).toContain('test cards');
  });

  test('UPI: a slow approval stays processing, then becomes paid', async ({ api }) => {
    const id = await startPayment(api);
    await ShopApi.ok(await api.post(`/mockpay/sessions/${id}/pay`, { method: 'upi', upiId: 'pending@mockpay' }));
    expect((await payment(api, id)).status).toBe('processing');
    await settled(api, id, 'paid');
  });

  test('a payment expires after 15 minutes', async ({ api }) => {
    const id = await startPayment(api);
    const later = api.with({ 'x-vortex-clock': new Date(Date.now() + 16 * 60_000).toISOString() });
    expect((await ShopApi.ok(await later.get(`/mockpay/sessions/${id}`))).status).toBe('expired');
    expect((await api.post(`/mockpay/sessions/${id}/pay`, card(CARDS.success))).status()).toBe(409);
  });

  test('items added while paying stay in the cart', async ({ api }) => {
    const id = await startPayment(api);
    await api.addToCart(PRODUCTS.pragmaticTester.id, 1);
    await ShopApi.ok(await api.post(`/mockpay/sessions/${id}/pay`, card(CARDS.success)));
    await settled(api, id, 'paid');
    expect((await api.cart()).items.map((i: { productId: number }) => i.productId)).toEqual([PRODUCTS.pragmaticTester.id]);
  });

  test('the last item sells while someone is paying: the payment is refunded', async ({ api, adminApi, apiContext }) => {
    const product = await ShopApi.ok(await adminApi.post('/admin/products', { name: uniqueName('Last one'), category: 'Home', price: 20, stock: 1, description: 'Only one of these exists' }), 201);
    const id = await startPayment(api, product.id);
    const faster = new ShopApi(apiContext);
    await faster.createUser();
    await faster.placeOrder([[product.id]]);
    await ShopApi.ok(await api.post(`/mockpay/sessions/${id}/pay`, card(CARDS.success)));
    await settled(api, id, 'refunded');
    expect(await payment(api, id)).toMatchObject({ orderId: null, error: expect.stringContaining('left') });
    expect(await orders(api)).toHaveLength(0);
    await adminApi.delete(`/admin/products/${product.id}`);
  });

  test('the same Idempotency-Key reuses the payment, then returns its order', async ({ api }) => {
    await api.addToCart(PRODUCTS.mug.id, 1);
    const keyed = api.with({ 'Idempotency-Key': uniqueName('key') });
    const checkout = () => keyed.post('/checkout', { address: ADDRESS, payment: { method: 'gateway' } });
    const { sessionId } = await ShopApi.ok(await checkout(), 202);
    expect((await ShopApi.ok(await checkout(), 202)).sessionId).toBe(sessionId);
    await ShopApi.ok(await api.post(`/mockpay/sessions/${sessionId}/pay`, card(CARDS.success)));
    await settled(api, sessionId, 'paid');
    const { orderId } = await payment(api, sessionId);
    expect((await (await checkout()).json()).id).toBe(orderId);
    expect(await orders(api)).toHaveLength(1);
  });

  test('another customer cannot see the payment', async ({ api, apiContext }) => {
    const id = await startPayment(api);
    const other = new ShopApi(apiContext);
    await other.createUser();
    expect((await other.get(`/payments/${id}`)).status()).toBe(404);
    expect((await other.post(`/payments/${id}/webhooks/resend`)).status()).toBe(404);
  });
});
