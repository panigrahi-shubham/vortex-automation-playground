# SRS Phase 3 — implementation report

Phase 3 of the Vortex Automation Playground SRS ("sellers, messages and disruptions") is implemented for **legacy memory mode** (`SHOPLAB_STORAGE=legacy`). The PostgreSQL API (`/api/v2`) is unchanged. Phases 1 and 2 are described in [SRS_PHASE1_IMPLEMENTATION.md](SRS_PHASE1_IMPLEMENTATION.md) and [SRS_PHASE2_IMPLEMENTATION.md](SRS_PHASE2_IMPLEMENTATION.md). Phase 4 is not started.

Phase gate: "Buyer, seller and support threads work across two accounts; seller ownership enforced." Both parts are covered by API and browser tests that use separate accounts (see Tests added).

Verified on 13 Dec 2026 (local, legacy memory mode, Chromium):

| Check | Result |
| --- | --- |
| Full Playwright suite (`api`, `chromium`, `mobile`, `bugs`, `global-state`) | 352 passed, 1 skipped (after Phase 2: 334 passed, 1 skipped) |
| New Phase 3 API tests, run 3 times | 33 of 33 passed |
| New Phase 3 browser tests, run 2 times | 14 of 14 passed |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run test:workflows` | 26 of 26 passed |
| `npm run test:storefront-adapter` | 2 of 2 passed |
| PostgreSQL suites (`test:db`, `test:business:db`, `tests/postgres`) | Not run: no database was available |

## Requirement status

| ID | Status | Notes |
| --- | --- | --- |
| MSG-02 | Done (memory mode) | `/messages`: three-column message center (conversation list with search and All / Unread / Support / Sellers filters, the conversation, and a context panel with the order summary, product and people). Buyer ↔ seller conversations start from **Contact seller** on a product page; buyer ↔ support conversations from **Get help** on an order or **New message**. A conversation created from an order shows that order's id, status, total, items and tracking. Unread counts per conversation and in the user menu; "Mark unread"; resolving and reopening (a buyer reply reopens). Images: PNG, JPG or WebP up to 5 MB, up to 4 per message, uploaded with `POST /api/uploads` and only visible to the conversation's people. Support threads are visible to every `support` and `admin` account. No live push: the page refreshes the list when you act and the badge on navigation. |
| SEL-01 | Done (memory mode) | `/seller/new` and `/seller/products/:id`: name, description, category, brand, up to 8 images (reorder by "Make cover", remove), price, compare-at price, cost with margin, SKU, low-stock level, and one option (e.g. Colour) with up to 10 values, each with its own price, stock and SKU. Draft / Published, a readiness checklist (7 items) and a shop preview. Publishing validates everything and returns `422` with per-field errors ("3 fields need attention"). A published product is in `GET /api/products` and the shop on the next page load; drafts are not. Shoppers must choose an option before adding to cart, and the option's price is charged. |
| SEL-02 | Done (memory mode) | Delete opens a dialog that shows the impact (carts, saved lists, wishlists, open orders) and asks for the SKU. The product moves to Trash, is removed from carts, saved lists and wishlists (affected shoppers get an email), and the toast offers Undo. Trash keeps products for 30 days with a days-left counter; Restore brings the product back with its reviews and rating. After 30 days restore returns `410` and the product is deleted. "Delete forever" is available from Trash. Open orders keep their lines. |
| SEL-03 | Done (memory mode) | Every product has a `sellerId`: Electronics → `seller_user` (Keyhaus Store), Sports → `seller_two` (Trailhead Sports), everything else → `vortex_retail` (Vortex Retail). Product pages show "Sold by". `GET/PATCH/DELETE /api/seller/products/:id` on another seller's product returns `403` with code `not_owner`; non-seller accounts get `403` on every `/api/seller/*` route. The UI shows "Not your product". |
| DIS-01 | Done (memory mode) | Off by default; Store mode (`x-vortex-mode: store`, sent by the site in Store mode) always turns it off. In Practice mode it is switched on per user (`PUT /api/me/disruptions {"loginRateLimit": true}` or the Disruptions card on `/practice`), per browser session (`?disrupt=login-rate-limit`, cleared by `?disrupt=off`) or per request (header `x-vortex-disrupt: login-rate-limit`). Then failures 1–5 within 10 minutes return `401` with `attemptsLeft` 4…0, and the 6th attempt returns `429` with `code: login_rate_limited`, `retryAfterSeconds`, `retryAt` and a `Retry-After` header. The lock lasts 5 minutes and follows the test clock (`x-vortex-clock`). While it is on, the older permanent lock after 5 failures does not apply. A successful sign-in clears the counter. |

## Changes to existing behaviour

- Four new accounts (password `secret123`): `seller_user`, `seller_two`, `vortex_retail` (role `seller`) and `support_user` (role `support`). They are listed on the sign-in page's test accounts.
- Products gain `sellerId`; products created by sellers also have `images`, `options`, `compareAtPrice` and `status`. Seller cost is never in public product responses.
- Cart lines for products with options carry `variant.option` (`{ name, value }`); the line id includes the value, and the price and stock come from that value. `POST /api/cart` without an option for such a product returns `422` "Please choose a Colour" (or the option's name).
- Restocking after cancellations and returns updates the option's stock too.
- `POST /api/test/reset-me` also clears your disruptions and sign-in counters.
- `POST /api/login` has a fixed safety ceiling of 120 requests per minute per username (`429`, code `login_flood`), always on and separate from the DIS-01 disruption. It uses `express-rate-limit`.
- Request bodies over a route's limit now say which limit applies ("File too large (max 5 MB)").
- The practice OpenAPI document is now `docs/api/openapi.practice.v0.3.json` (58 operations); `openapi.practice.v0.2.json` was replaced by it.

## API

| Method and path | Purpose |
| --- | --- |
| `POST /api/uploads?name=` | Upload one image (raw body). `415` for other types, `413` over 5 MB |
| `GET /api/uploads/:id` | Image; public when a published product uses it |
| `GET /api/sellers`, `GET /api/sellers/:id` | Stores and product counts |
| `GET/POST /api/seller/products` | Your products (`status=all\|published\|draft\|trash`, `q`) with counts; add one |
| `GET/PATCH/DELETE /api/seller/products/:id` | Read, change, delete (`{ confirm: SKU, permanent? }`) |
| `GET /api/seller/products/:id/impact` | What a delete would affect |
| `POST /api/seller/products/:id/restore` | Undo a delete |
| `GET /api/seller/orders` | Orders that include your products |
| `GET/POST /api/messages/threads` | Your conversations (`filter`, `q`); start one |
| `GET/PATCH /api/messages/threads/:id` | Read (marks read); resolve or reopen |
| `POST /api/messages/threads/:id/messages` | Reply, with up to 4 image ids |
| `POST /api/messages/threads/:id/read` | Mark read, or unread with `{ read: false }` |
| `GET /api/messages/unread`, `POST /api/messages/read-all` | Badge count; mark all read |
| `GET/PUT /api/me/disruptions` | Your disruptions |

## Tests added

| File | Tests |
| --- | --- |
| `tests/api/srs-phase3.api.spec.ts` | 11 |
| `tests/e2e/srs-phase3.spec.ts` (includes axe checks on `/messages`, `/seller/new` and `/seller`) | 7 |

Browser tests create their own products in the Home category and sign in as separate buyer, seller and support accounts in separate browser contexts. Tests never change seeded products, so the exact counts in older tests still hold when everything runs in parallel against one server.

## Files

New: `server/srs-seller-routes.js`, `server/srs-message-routes.js`, `server/stock.cjs`, `web/js/views/seller.js`, `web/js/views/messages.js`, `docs/api/openapi.practice.v0.3.json`, this report, and the test files above.

Changed: `server/api.js`, `server/store.js`, `server/srs-order-routes.js`, `server/srs-test-routes.js`, `web/css/srs.css`, `web/js/app.js`, `web/js/core.js`, `web/js/views/{auth,cart,checkout,orders,practice,product,shop}.js`, `web/pages/testing-guide.html`, `tests/support/test-data.ts`, `tests/api/openapi-practice.api.spec.ts`, `docs/api/README.md`, `README.md`, the phase 1 and 2 reports.

## Open points

- PostgreSQL mode has none of the Phase 3 features. The older `/business` seller workspace and `/marketplace` are separate features and are not connected to `/seller` or `/messages`.
- Data is in memory: uploads, conversations and seller products are lost when the server restarts.
- Products support one option (e.g. Colour); several options combined (Colour × Size) are not supported.
- Support agents are not assigned per conversation beyond the first reply; there is no support queue page.
- Still open from Phase 2: ACC-03 (not done) and NFR-01 (not measured).
