# VORTEX — AUTOMATION PLAYGROUND

**Built to Break. Designed to Test.**

[Visit the live playground](https://vortex-qa.onrender.com) · [Testing guide](https://vortex-qa.onrender.com/pages/testing-guide.html) · [About](https://vortex-qa.onrender.com/pages/about.html) · [Future roadmap](docs/ROADMAP.md)

The live site sleeps when nobody is using it, so the first visit can take about a minute to load.

VORTEX is an existing Express and vanilla-JavaScript e-commerce application for practising browser, API and database automation. It includes catalog, account, cart, checkout and order journeys, a B2B business portal, UI Lab, network controls and intentionally defective legacy exercises.

## About

Vortex Automation Playground gives testers a realistic website on which to learn, experiment and build their own automation frameworks. Its simulated buyer storefront and business portal offer practical workflows and browser interactions without requiring real purchases. The website, Vortex Web Recorder, Android application and Android Recorder are separate Vortex projects; this repository contains the website and its supporting API and database.

The supported runtime uses **Supabase/PostgreSQL through Prisma**. A separate in-memory compatibility mode preserves the original reference suite and test controls; it is not the production persistence model.

## Quick start

Requirements: Node.js **24.x**, npm, and a dedicated development PostgreSQL database.

```bash
npm ci
cp .env.example .env              # fill in development-only values
npm run db:generate
npm run db:migrate                 # applies migrations to the configured database
npm run db:seed:catalog            # upserts seeded products; creates no accounts
npx playwright install chromium    # needed for browser tests/smoke
npm start                          # builds TypeScript, then serves port 3000
```

Open `http://localhost:3000/shop` and register an account. The catalog seed does not create users. See [docs/SETUP.md](docs/SETUP.md) for connection-pooler URLs, MFA/test-key handling, every command's side effects, and safe legacy startup.

## Runtime modes

| Mode | Selection | Frontend API | Intended use |
|---|---|---|---|
| PostgreSQL | `DATABASE_URL` set and `SHOPLAB_STORAGE` is not `legacy` | `/api/v2` through `web/js/api-v2.js` | Primary persistent application |
| Legacy memory | `SHOPLAB_STORAGE=legacy`, or no `DATABASE_URL` | `/api` | Reference regression suite and original test controls |

**Public memory demo.** Production (`NODE_ENV=production` or `VERCEL_ENV=production`) refuses memory mode unless you also set `VORTEX_PUBLIC_MEMORY_DEMO=1`. With `SHOPLAB_STORAGE=legacy` and that flag, a production deployment serves the in-memory API so the SRS phase 1–3 features work. Test controls (`/api/test/*`, `/api/reset`, `/api/chaos`) still return 404. Data lives in the server's memory, so it resets whenever the server restarts.

Run the memory demo on **one** server process. Vercel can run several at once, and each has its own memory, so signed-in visitors lose their session, cart and orders. [`render.yaml`](render.yaml) sets up a single instance on Render: in the Render dashboard choose **New > Blueprint**, connect this repository, pick the branch and select **Deploy Blueprint**. The free plan sleeps after 15 minutes without visitors, takes about a minute to wake and then starts with fresh data.

`GET /api/config` reports the selected storage. The SPA reads it before routing. These storage modes do **not** implement the planned Normal / Practice / Defect Lab runtime modes described in the master plan.

The legacy suite is pinned to memory mode by `playwright.config.ts`. Stop another local server on port 3000 before letting Playwright manage its own server; otherwise a local run can reuse a server in the wrong mode. Do not run the reset-driven reference suite against a shared or public instance.

## Current feature areas

- Registration, persistent sessions, authenticator MFA, protected development recovery, profile/settings and avatar storage in PostgreSQL mode.
- Catalog search/filter/sort/pagination, reviews/ratings, variants, wishlist, cart, coupons, shipping, simulated checkout, orders, cancellation and CSV invoices.
- Server-authorized admin functions and a transactional outbox foundation; durable subscribers and all remaining business workflows are not complete.
- Legacy email OTP inbox, global/per-request chaos controls, seeded defects, live order events and simulated 3-D Secure, with mode-specific limitations.
- `/lab` offers browser exercises for dialogs, frames, shadow DOM, drag and drop, downloads, keyboard interactions, and accessibility.
- `/business` provides a private seller workspace, simulated business travel and finance, and a learning academy. See [business portal workflows and setup](docs/BUSINESS_PORTAL.md).
- `/marketplace` connects separate buyer and seller accounts through published listings, quote requests and seller replies. See the [marketplace walkthrough, API and Playwright setup](docs/MARKETPLACE.md).

### SRS phases 1–3 (legacy memory mode)

The storefront is being brought in line with the playground SRS in phases. Phases 1–3 are implemented for **legacy memory mode** (`SHOPLAB_STORAGE=legacy`); the PostgreSQL API (`/api/v2`) has only part of Phase 1 and none of Phases 2–3.

- **Phase 1 — Store and Practice split:** `?mode=store` / `?mode=practice`, test cards, order timeline, inbox messages, per-user test controls. See [the Phase 1 report](docs/SRS_PHASE1_IMPLEMENTATION.md).
- **Phase 2 — a realistic store:** 208 products in 8 categories, facets and search suggestions, save for later, price-change notices, more payment methods, guest checkout, account dashboard, tracking, partial cancellation and returns, a test clock. See [the Phase 2 report](docs/SRS_PHASE2_IMPLEMENTATION.md).
- **Phase 3 — sellers, messages and disruptions:** see [the Phase 3 report](docs/SRS_PHASE3_IMPLEMENTATION.md).
  - `/seller` — seller dashboard. Sellers add products with images, price, compare-at price, cost, SKU and one option with per-value price and stock, save them as draft or publish them, and delete them to a 30-day Trash with Undo. Deleting asks you to type the SKU. A seller can only change their own products (`403 not_owner` otherwise).
  - `/messages` — message center for buyer ↔ seller and buyer ↔ support conversations, with order context, unread counts (badge in the user menu) and image attachments (PNG, JPG or WebP up to 5 MB). Start one from **Contact seller** on a product page or **Get help** on an order.
  - Login rate limit disruption (DIS-01): off by default. In Practice mode, turn it on per user from the Practice page or `PUT /api/me/disruptions {"loginRateLimit": true}`, for one browser session with `?disrupt=login-rate-limit` (`?disrupt=off` clears it), or for one request with the header `x-vortex-disrupt: login-rate-limit`. Then 5 failed sign-ins in 10 minutes pause sign-in for 5 minutes; the 6th attempt returns `429` with `Retry-After` and `retryAt`. Store mode (`x-vortex-mode: store`) always turns it off.
- The API added by these phases is described in [docs/api/openapi.practice.v0.3.json](docs/api/openapi.practice.v0.3.json).

The route-by-route implementation and reference-design gaps are tracked in [docs/PAGE_DESIGN_INVENTORY.md](docs/PAGE_DESIGN_INVENTORY.md). A route or reference image is not evidence of visual parity.

## Legacy demo accounts

These accounts exist in **legacy memory mode**, not in the PostgreSQL catalog seed. Their shared demo password is `secret123`.

| User | Behavior |
|---|---|
| `standard_user` | Happy path |
| `locked_user` | HTTP 423 locked response |
| `slow_user` | Delayed login |
| `problem_user` | Seeded defects enabled |
| `mfa_user` | Email OTP through the legacy test inbox |
| `admin_user` | Legacy admin console |
| `seller_user` | Seller "Keyhaus Store": owns the Electronics products; uses `/seller` |
| `seller_two` | Seller "Trailhead Sports": owns the Sports products |
| `vortex_retail` | Seller "Vortex Retail": owns every other category |
| `support_user` | Support agent "Priya from support": answers support conversations in `/messages` |

PostgreSQL authenticator MFA is different from legacy email OTP. PostgreSQL recovery codes are available only through the protected development sink when `ORVILO_TEST_KEY` is configured; no production email delivery is implemented.

## Verification commands

```bash
npm run typecheck
npm run test:workflows
npm run test:pricing
npm run test:storefront-adapter
npm test                                      # legacy Playwright projects
npx playwright test --project=chromium --project=mobile
npm run test:api
npm run test:bugs                             # intentional expected-failure exercises
```

Database integration and browser smoke tests require a dedicated development database and have fixture side effects; read [docs/SETUP.md](docs/SETUP.md#6-verification-and-test-commands) before running them. Seeded-defect tests intentionally expect failures and are not evidence that defects were fixed. The visual snapshot remains opt-in.

## Documentation and status

- [Setup and configuration](docs/SETUP.md)
- [Current master plan](docs/VORTEX_AUTOMATION_PLAYGROUND_MASTER_PLAN.md)
- [Page and design-reference inventory](docs/PAGE_DESIGN_INVENTORY.md)
- [Automation compatibility contract](docs/AUTOMATION_COMPATIBILITY.md)
- [Historical baseline validation — 29 October 2026](docs/BASELINE_VALIDATION.md)
- [Chronological migration history](MIGRATION.md)
- [Legacy seeded-defect answer key](BUGS.md)
- SRS implementation reports: [phase 1](docs/SRS_PHASE1_IMPLEMENTATION.md), [phase 2](docs/SRS_PHASE2_IMPLEMENTATION.md), [phase 3](docs/SRS_PHASE3_IMPLEMENTATION.md)
- [API contracts](docs/api/README.md)

The live production deployment passed a customer journey and browser/API checks on 30 October 2026; see [deployment status](docs/DEPLOYMENT_STATUS.md). The historical baseline is not a fresh guarantee for every feature. Production password recovery is unavailable, and legacy test controls are disabled. Scoped fixtures and resets, durable event processing, additional commerce workflows and full design verification remain future work; see the [roadmap](docs/ROADMAP.md).
