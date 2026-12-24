// MockPay: a fake hosted payment gateway, for practising redirects, webhooks and signatures (memory API only).
// The flow copies real gateways: checkout creates a session, the shopper pays on /mockpay/:id, MockPay sends a
// signed webhook, and the webhook (not the browser coming back) creates the order. No money moves.
const crypto = require('crypto');

const WEBHOOK_SECRET = 'mockpay-practice-secret'; // published on purpose, so tests can sign their own webhooks
const SIGNATURE_MAX_AGE_S = 300;
const SESSION_MS = 15 * 60e3;
const WEBHOOK_DELAY_MS = 400;
const SLOW_WEBHOOK_DELAY_MS = 4000;
const MAX_ATTEMPTS = 3;
const OTP = '123456';
const APPROVED_CARDS = new Set(['4242424242424242', '5555555555554444']);
const UPI_OUTCOMES = { 'success@mockpay': 'ok', 'pending@mockpay': 'slow', 'fail@mockpay': 'declined' };

const sign = (timestamp, raw) => crypto.createHmac('sha256', WEBHOOK_SECRET).update(`${timestamp}.${raw}`).digest('hex');
const signatureHeader = (raw, timestamp = Math.floor(Date.now() / 1000)) => `t=${timestamp},v1=${sign(timestamp, raw)}`;

function signatureError(raw, header) {
  const match = /^t=(\d{1,12}),v1=([a-f0-9]{64})$/.exec(String(header || ''));
  if (!match) return 'Missing or malformed MockPay-Signature header';
  if (!crypto.timingSafeEqual(Buffer.from(match[2], 'hex'), Buffer.from(sign(match[1], raw), 'hex'))) return 'Signature does not match the request body';
  if (Math.abs(Date.now() / 1000 - Number(match[1])) > SIGNATURE_MAX_AGE_S) return 'Signature timestamp is too old';
  return null;
}

module.exports = function registerMockPay(api, { db, auth, fail, placeOrder, rememberOrder, nowOf, expiryError, cardOutcomes, otpCards, timeoutCard }) {
  const returnUrl = s => `/checkout/return?session=${s.id}`;

  function createSession({ username, address, view, idempotencyKey }) {
    const open = idempotencyKey && Object.values(db.mockpaySessions).find(s => s.idempotencyKey === idempotencyKey && s.status === 'open');
    if (open) return open;
    const id = `mps_${crypto.randomBytes(12).toString('hex')}`;
    const now = Date.now();
    return (db.mockpaySessions[id] = {
      id, username, address, view, idempotencyKey, status: 'open', amount: view.total, currency: 'USD', reference: `CART-${id.slice(-6).toUpperCase()}`,
      attempts: 0, method: null, awaitingCode: false, codeAttempts: 0, orderId: null, error: null, pending: null, deliveries: [],
      createdAt: new Date(now).toISOString(), expiresAt: new Date(now + SESSION_MS).toISOString()
    });
  }

  /* ---------- gateway -> store: signed webhooks ---------- */
  function receive(raw, header) {
    const problem = signatureError(raw, header);
    if (problem) return { status: 400, body: { error: problem, code: 'invalid_signature' } };
    let event;
    try { event = JSON.parse(raw); } catch { return { status: 400, body: { error: 'Malformed JSON body' } }; }
    const data = (event && event.data) || {};
    const s = Object.hasOwn(db.mockpaySessions, String(data.sessionId)) ? db.mockpaySessions[data.sessionId] : null;
    if (!event.id || !s) return { status: 404, body: { error: 'Payment session not found' } };
    // Gateways deliver the same event more than once, so handling it twice must change nothing
    if (db.mockpayEvents[event.id]) return { status: 200, body: { received: true, duplicate: true } };
    if (!['payment.succeeded', 'payment.failed', 'payment.cancelled'].includes(event.type)) return { status: 200, body: { received: true, ignored: true } };
    if (data.amount !== s.amount) return { status: 422, body: { error: 'Amount does not match the payment session' } };
    if (!['open', 'processing'].includes(s.status)) return { status: 409, body: { error: `Payment session is already ${s.status}` } };
    db.mockpayEvents[event.id] = true;
    s.pending = null;
    if (event.type !== 'payment.succeeded') {
      s.status = event.type === 'payment.failed' ? 'failed' : 'cancelled';
      return { status: 200, body: { received: true } };
    }
    const user = db.users[s.username];
    const placed = user
      ? placeOrder({ user, get: () => undefined }, s.address, '', { method: 'gateway', account: s.method || 'Paid', sessionId: s.id }, s.view)
      : { error: [410, 'The customer account no longer exists'] };
    if (placed.error) { s.status = 'refunded'; s.error = placed.error[1]; } // paid, but the store cannot fulfil it
    else { s.status = 'paid'; s.orderId = placed.order.id; rememberOrder(placed.order, s.idempotencyKey); }
    return { status: 200, body: { received: true } };
  }
  function deliver(s, event) {
    const raw = JSON.stringify(event);
    const signature = signatureHeader(raw);
    const response = receive(raw, signature);
    const delivery = { eventId: event.id, type: event.type, payload: raw, signature, responseStatus: response.status, response: response.body, at: new Date().toISOString() };
    s.deliveries.push(delivery);
    return delivery;
  }
  const newEvent = (s, type) => ({ id: `evt_${crypto.randomBytes(10).toString('hex')}`, type, createdAt: new Date().toISOString(), data: { sessionId: s.id, amount: s.amount, currency: s.currency, reference: s.reference } });
  function settle(s) {
    if (s.pending && Date.now() >= s.pending.dueAt) { const { event } = s.pending; s.pending = null; deliver(s, event); }
  }
  function succeed(s, method, delay) {
    Object.assign(s, { status: 'processing', method, awaitingCode: false, error: null, pending: { event: newEvent(s, 'payment.succeeded'), dueAt: Date.now() + delay } });
    // The timer sends it even if the shopper never comes back. Reads settle it too, for hosts that pause timers.
    setTimeout(() => settle(s), delay + 5).unref();
  }

  /* ---------- the hosted page's API: knowing the random session id is the access check ---------- */
  function session(req, res, next) {
    const s = Object.hasOwn(db.mockpaySessions, req.params.id) ? db.mockpaySessions[req.params.id] : null;
    if (!s) return fail(res, 404, 'Payment session not found');
    settle(s);
    if (s.status === 'open' && nowOf({ get: h => req.get(h), user: { username: s.username } }) > Date.parse(s.expiresAt)) s.status = 'expired';
    req.session = s;
    next();
  }
  const mustBeOpen = (req, res, next) => (req.session.status === 'open' ? next() : fail(res, 409, `This payment is already ${req.session.status}`, { code: 'session_closed', returnUrl: returnUrl(req.session) }));
  const pageView = s => ({ id: s.id, status: s.status, amount: s.amount, currency: s.currency, merchant: 'VORTEX', reference: s.reference, awaitingCode: s.awaitingCode, attemptsLeft: MAX_ATTEMPTS - s.attempts, expiresAt: s.expiresAt, returnUrl: returnUrl(s) });
  function decline(s, res, message, code) {
    s.attempts++;
    s.awaitingCode = false;
    s.error = message;
    const attemptsLeft = MAX_ATTEMPTS - s.attempts;
    if (!attemptsLeft) deliver(s, newEvent(s, 'payment.failed'));
    return fail(res, 402, message, { code, attemptsLeft, ...(attemptsLeft ? {} : { returnUrl: returnUrl(s) }) });
  }
  const approved = (s, res) => res.json({ status: s.status, returnUrl: returnUrl(s) });

  api.get('/mockpay/sessions/:id', session, (req, res) => res.set('Cache-Control', 'no-store').json(pageView(req.session)));

  api.post('/mockpay/sessions/:id/pay', session, mustBeOpen, (req, res) => {
    const s = req.session, b = req.body || {};
    s.awaitingCode = false;
    if (b.method === 'upi') {
      const upiId = String(b.upiId || '').trim().toLowerCase();
      const outcome = Object.hasOwn(UPI_OUTCOMES, upiId) ? UPI_OUTCOMES[upiId] : null;
      if (!outcome) return fail(res, 422, 'Validation failed', { fields: { upiId: 'Use success@mockpay, pending@mockpay or fail@mockpay' } });
      if (outcome === 'declined') return decline(s, res, 'The UPI request was declined', 'upi_declined');
      succeed(s, upiId, outcome === 'slow' ? SLOW_WEBHOOK_DELAY_MS : WEBHOOK_DELAY_MS);
      return approved(s, res);
    }
    if (b.method !== 'card') return fail(res, 422, 'Validation failed', { fields: { method: 'Choose card or UPI' } });
    const card = String(b.cardNumber || '').replace(/\s+/g, '');
    const known = APPROVED_CARDS.has(card) || Object.hasOwn(cardOutcomes, card) || otpCards.has(card) || card === timeoutCard;
    const fields = {};
    if (!known) fields.cardNumber = 'Use one of the listed test cards. Never enter a real card.';
    const expiry = expiryError(b.expiry);
    if (expiry) fields.expiry = expiry;
    if (!/^\d{3}$/.test(b.cvv || '')) fields.cvv = 'CVV must be 3 digits';
    if (Object.keys(fields).length) return fail(res, 422, 'Validation failed', { fields });
    if (card === timeoutCard) return fail(res, 504, 'The bank did not respond. You have not been charged.', { code: 'network_timeout' });
    if (cardOutcomes[card]) return decline(s, res, cardOutcomes[card][1], cardOutcomes[card][2]);
    s.method = `${card.startsWith('4') ? 'Visa' : 'Mastercard'} ending in ${card.slice(-4)}`; // the full number is never kept
    if (otpCards.has(card)) { s.awaitingCode = true; s.codeAttempts = 0; return res.status(202).json({ status: 'requires_code' }); }
    succeed(s, s.method, WEBHOOK_DELAY_MS);
    approved(s, res);
  });

  api.post('/mockpay/sessions/:id/confirm', session, mustBeOpen, (req, res) => {
    const s = req.session;
    if (!s.awaitingCode) return fail(res, 409, 'This payment is not waiting for a code');
    if (String((req.body || {}).code) !== OTP) {
      s.codeAttempts++;
      if (s.codeAttempts >= MAX_ATTEMPTS) return decline(s, res, 'Too many wrong codes', 'authentication_failed');
      const left = MAX_ATTEMPTS - s.codeAttempts;
      return fail(res, 422, `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left`, { codeAttemptsLeft: left });
    }
    succeed(s, s.method, WEBHOOK_DELAY_MS);
    approved(s, res);
  });

  api.post('/mockpay/sessions/:id/cancel', session, mustBeOpen, (req, res) => {
    deliver(req.session, newEvent(req.session, 'payment.cancelled'));
    approved(req.session, res);
  });

  api.post('/mockpay/webhook', (req, res) => {
    const r = receive(req.rawBody ? req.rawBody.toString('utf8') : '', req.get('MockPay-Signature'));
    res.status(r.status).json(r.body);
  });

  /* ---------- the store's side, for the signed-in owner ---------- */
  const mine = (req, res, next) => (req.session.username === req.user.username ? next() : fail(res, 404, 'Payment session not found'));
  api.get('/payments/:id', auth, session, mine, (req, res) => {
    const s = req.session;
    res.set('Cache-Control', 'no-store').json({ id: s.id, status: s.status, amount: s.amount, orderId: s.orderId, error: s.error });
  });
  api.get('/payments/:id/webhooks', auth, session, mine, (req, res) => res.json(req.session.deliveries));
  api.post('/payments/:id/webhooks/resend', auth, session, mine, (req, res) => {
    const last = req.session.deliveries.at(-1);
    if (!last) return fail(res, 409, 'No webhook has been sent for this payment yet');
    res.json(deliver(req.session, JSON.parse(last.payload)));
  });

  return { createSession };
};
