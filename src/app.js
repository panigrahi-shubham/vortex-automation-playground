require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const express = require('express');
const path = require('path');
const fs = require('node:fs');
const { productionLocked } = require('./test-hooks/guard');
const { configureHttp, sendDocument } = require('./http/hardening');

const app = express();
app.disable('x-powered-by');
const production = productionLocked();
const { logError } = configureHttp(app, production);
// The MockPay webhook signature covers the exact bytes sent, so that route keeps them
app.use(express.json({ limit: '200kb', verify: (req, _res, buf) => { if (req.originalUrl.split('?')[0] === '/api/mockpay/webhook') req.rawBody = buf; } }));

// SHOPLAB_STORAGE=legacy lets the original suite run against memory even when DATABASE_URL is present.
const legacyRequested = process.env.SHOPLAB_STORAGE === 'legacy';
const hasDatabase = !!process.env.DATABASE_URL;
// A public production release must run on PostgreSQL unless the operator explicitly opts in to serving
// the seeded memory demo (VORTEX_PUBLIC_MEMORY_DEMO=1 together with SHOPLAB_STORAGE=legacy). Test controls
// stay disabled in production either way (see test-hooks/guard.js).
const memoryDemoAllowed = process.env.VORTEX_PUBLIC_MEMORY_DEMO === '1';
const configError = !production ? null : legacyRequested ? (memoryDemoAllowed ? null : 'Legacy memory storage is not permitted in production') : !hasDatabase ? 'DATABASE_URL is required in production' : null;
const storage = configError ? 'unavailable' : legacyRequested || !hasDatabase ? 'memory' : 'postgres';
const database = storage === 'postgres' ? require('../dist/db/client').prisma : null;

app.get('/api/health', (_req, res) => res.json({ ok: true, uptime: Math.round(process.uptime()), version: '2.0.0' }));
app.get('/api/ready', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (configError) return res.status(503).json({ ready: false });
  try {
    if (database) await database.$queryRaw`SELECT 1`;
    res.json({ ready: true, storage });
  } catch (error) {
    logError(res, error, 'Database readiness check failed');
    res.status(503).json({ ready: false });
  }
});

if (configError) {
  app.use('/api', (_req, res) => res.status(503).json({ error: 'Service configuration is incomplete' }));
} else {
  app.get('/api/config', (req, res) => {
    const stageHost = process.env.VORTEX_MARKETPLACE_STAGING_HOST;
    const marketStaging = stageHost && stageHost !== 'vortex-qa.vercel.app' && req.hostname === stageHost;
    res.set('Cache-Control', 'no-store').json({
      storage,
      recoveryAvailable: storage === 'postgres' && require('../dist/auth/recovery-routes').recoveryAvailable(),
      ...(marketStaging ? { vortexMarketplaceStaging: true } : {})
    });
  });
  app.post('/api/graphql', require('./practice/graphql').catalogGraphql(database));
  app.use('/mock-idp', require('./practice/mock-idp').mockIdp({ database, production }));

  if (storage === 'postgres') {
    app.use('/api/v2', require('../dist/practice/routes').practiceRoutes(database));
    app.use('/api/v2', require('../dist/modules/catalog/metadata').metadataRoutes());
    const { catalogRoutes } = require('../dist/modules/catalog/routes');
    const prisma = database;
    app.use('/api/v2/business', require('../server/business-routes.cjs').businessRoutes({ db: prisma, auth: require('../dist/auth/database-sessions').requireSession(prisma) }));
    app.use('/api/v2/marketplace', require('../dist/modules/marketplace/routes').marketplaceRoutes(prisma));
    app.use('/api/v2', require('../dist/auth/routes').authRoutes(prisma));
    app.use('/api/v2', require('../dist/auth/account-routes').accountRoutes(prisma));
    app.use('/api/v2', require('../dist/auth/avatar-routes').avatarRoutes(prisma));
    app.use('/api/v2', require('../dist/modules/admin/routes').adminRoutes(prisma));
    app.use('/api/v2', require('../dist/auth/recovery-routes').recoveryRoutes(prisma));
    app.use('/api/v2', require('../dist/auth/mfa-routes').mfaRoutes(prisma));
    app.use('/api/v2', catalogRoutes(prisma));
    app.use('/api/v2', require('../dist/modules/reviews/routes').reviewRoutes(prisma));
    app.use('/api/v2', require('../dist/modules/wishlist/routes').wishlistRoutes(prisma));
    app.use('/api/v2', require('../dist/modules/cart/routes').cartRoutes(prisma));
    app.use('/api/v2', require('../dist/modules/orders/routes').orderRoutes(prisma));
    app.use('/api/v2', (_req, res) => res.status(404).json({ error: 'Not found' }));
  }

  // The legacy in-memory API is a development/reference surface; production exposes only /api/v2,
  // unless the operator opted in to the public memory demo above.
  if (production && storage !== 'memory') app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  else {
    app.use('/api/business', require('../server/business-routes.cjs').businessRoutes({ auth: require('./auth/sessions').auth }));
    app.use('/api', require('../server/api'));
  }
}

const pub = path.join(__dirname, '../web');
app.use('/js/vendor/three', express.static(path.dirname(require.resolve('three')), { maxAge: '1d', index: false }));
const pages = new Map(fs.readdirSync(path.join(pub, 'pages')).filter(name => name.endsWith('.html'))
  .map(name => [name, fs.readFileSync(path.join(pub, 'pages', name), 'utf8')]));
const index = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const documentRoute = name => (_req, res) => sendDocument(res, pages.get(name));
app.get('/index.html', (_req, res) => sendDocument(res, index));
app.get('/pages/:name', (req, res, next) => {
  const page = pages.get(req.params.name);
  if (!page) return next();
  sendDocument(res, page);
});
app.use(express.static(pub, { index: false, maxAge: '1h' }));

// Lab helper pages (served as real documents so popups / new tabs / iframes have their own URLs)
app.get('/lab/popup', documentRoute('popup.html'));
app.get('/lab/frame-outer', documentRoute('frame-outer.html'));
app.get('/lab/frame-inner', documentRoute('frame-inner.html'));
app.get('/terms', documentRoute('terms.html'));
app.get('/bank/3ds', documentRoute('bank-3ds.html'));
app.get('/mockpay/:id', documentRoute('mockpay.html'));

// JSON errors for /api even when body parsing fails before the router runs
app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' });
  if (err.type === 'encoding.unsupported') return res.status(415).json({ error: 'Compressed request bodies are not supported' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Payload too large' });
  logError(res, err, 'Unhandled server error');
  res.status(500).json({ error: 'Internal server error' });
});

// SPA fallback: every other GET renders the app shell (history-API routing)
app.get(/^\/(?!api\/).*/, (_req, res) => sendDocument(res, index));


module.exports = app;










