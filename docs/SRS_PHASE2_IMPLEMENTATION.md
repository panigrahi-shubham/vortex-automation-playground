# SRS Phase 2 — implementation report

Phase 2 of the Vortex Automation Playground SRS ("a realistic store") is implemented for **legacy memory mode** (`SHOPLAB_STORAGE=legacy`). The PostgreSQL API (`/api/v2`) is unchanged except where noted. Phase 1 is described in [SRS_PHASE1_IMPLEMENTATION.md](SRS_PHASE1_IMPLEMENTATION.md). Phase 3 is described in [SRS_PHASE3_IMPLEMENTATION.md](SRS_PHASE3_IMPLEMENTATION.md); phase 4 is not started.

Verified on 12 Dec 2026 (local, legacy memory mode, Chromium):

| Check | Result |
| --- | --- |
| Full Playwright suite (`api`, `chromium`, `mobile`, `bugs`, `global-state`) | 334 passed, 1 skipped (after Phase 1: 302 passed, 1 skipped) |
| New Phase 2 tests plus the bug suite, run 5 times each | 210 of 210 passed |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run test:workflows` | 26 of 26 passed |
| `npm run test:storefront-adapter` | 2 of 2 passed |
| PostgreSQL suites (`test:db`, `test:business:db`, `tests/postgres`) | Not run: no database was available |
| Lighthouse / performance budget (NFR-01) | Not measured: no Lighthouse run was possible in this environment |

## Requirement status

| ID | Status | Notes |
| --- | --- | --- |
| CAT-01 | Done | 208 products (ids 1-208) in 8 categories: Electronics, Books, Home, Toys, Fashion, **Sports, Beauty, Garden**, 26 each. Ids 1-40 are unchanged. Every product has a `brand`. New names avoid the words existing tests search for (keyboard, lamp, robot, webcam). Data is in `server/catalog-extended.cjs` and identical after every reset. New products use the SVG placeholder image (no photos). PostgreSQL seed not extended. |
| CAT-02 | Done | Brand and On sale facets plus live counts for category, brand, in stock and on sale. Counts come from `GET /api/products/facets` (same query string as `/products`); each facet ignores its own selection. Kept out of the `/products` response so its exact shape and query string stay as before. |
| CAT-03 | Done | Suggestions dropdown after 2 characters (`GET /api/search/suggest`, up to 8, arrow keys + Enter, Esc closes). "Did you mean" for typos, on the empty results page and in the dropdown (edit distance 1 for words of 4 letters or fewer, 2 otherwise). BUG-04 still reproduces. |
| CAT-04 | Done | Grid button text is now "Add to cart". Its accessible name stays "Add {name} to cart", so existing locators keep working. |
| PDP-03 | Done (memory mode) | "Customers also bought" row: products bought in the same orders first, then the best-rated in-stock items from the same category (up to 6). Test IDs inside the row are prefixed `also-bought-` so they do not clash with the product's own. |
| PDP-05 | Done | Low-stock message from 5 units (was 3) on the grid and product page. Products 41-208 include some with 3-5 units (every 11th id). |
| CART-01 | Done | "Save for later" moves a line out of the cart; the list survives clearing the cart and placing an order; "Move to cart" and "Remove" on each saved item. The old button that moves a line to the wishlist is kept and now reads "Move to wishlist" (same accessible name and test ID). |
| CART-02 | Done | The cart remembers each line's price when it was added. If it changed, the cart shows old → new prices and disables checkout until the shopper accepts; `POST /api/checkout` returns 409 `price_changed` meanwhile. `POST /api/test/cart/:lineId/reprice` triggers this for your own cart without touching the shared catalog. |
| CART-04 | Done | New coupons `MIN50` (10% off from $50), `ONCE5` ($5 off, once per account) and `BOOKS15` (15% off Books lines only). Existing codes unchanged. Errors carry codes `coupon_used` and `coupon_category`. |
| PAY-02 | Done (memory mode) | Card, Vortex Pay wallet, UPI (Indian delivery addresses only) and cash on delivery (orders up to $500). Decline paths: `declined@vortexpay.test`, UPI IDs starting `fail@`. Orders store `payment.method`; no full card number is stored. Database mode still offers cards only. |
| ACC-01 | Done (memory mode) | "Continue as guest" on the sign-in page (`POST /api/guest`) starts a guest session; checkout asks for an email; the confirmation page offers "Create account" (`POST /api/me/upgrade`), which keeps the order, cart and wishlist. |
| ACC-02 | Done (memory mode) | Account tabs Dashboard (order count, total spent, status breakdown, saved items, recent activity), Addresses (add / edit / delete / default, up to 5, used at checkout through "Use a saved address") and Saved cards (brand, last 4 digits and expiry only; saved with "Save this card" at checkout or `POST /api/me/cards`). The Profile tab stays the default for `/account`. |
| ACC-03 | Not done | Needs the database-backed account features; not attempted in memory mode. |
| ORD-02 | Done (memory mode) | Orders get a carrier and tracking number when they ship; `GET /api/orders/:id/tracking` returns events (picked up, sorting hub, out for delivery, delivered) and an expected delivery date. Shown on the order page. |
| ORD-03 | Done (memory mode) | "Cancel items" on Placed / Processing orders cancels some units, restocks them and records a refund (unit price less its share of any discount, plus 8% tax). Cancelling everything left cancels the order. |
| ORD-04 | Done (memory mode) | "Return items" for 30 days after delivery, with a reason. Returns go Requested → Approved → Refunded (or Rejected) through `PATCH /api/admin/returns/:id` or `POST /api/test/returns/:id/advance`; refunds and emails at each step. No admin UI for returns yet (API only). |
| TST-05 | Done | Controllable clock: header `x-vortex-clock: <ISO date>` per request, or a per-user clock with `POST /api/test/clock` (`now` or `advanceDays`) and `DELETE /api/test/clock`. Used by return windows and tracking. Ignored in production. |
| TST-06 | Done | New seeded bugs BUG-09 (`BOOKS15` discounts the whole cart) and BUG-10 (partial-cancellation refunds leave out tax), in `BUGS.md` with `test.fail()` tests in `tests/bugs/seeded-bugs.spec.ts`. |
| TST-08 | Done | `docs/api/openapi.practice.v0.2.json` (now `openapi.practice.v0.3.json`, which adds phase 3): 35 operations added in phases 1-2, each with its SRS ids (`x-srs`); test controls marked `x-test-control`. `tests/api/openapi-practice.api.spec.ts` checks the document, that every operation is routed, and a few response shapes. |
| NFR-01 | Not measured | No Lighthouse or performance run was possible here. The facets call is a second request per shop load. |
| NFR-03 | Done (scoped) | axe WCAG 2.1 AA checks on the new UI: dashboard, address book, saved cards, cart with saved items, payment methods, guest account form, order page with tracking, "also bought" row. |
| NFR-04 | Done | Bottom tab bar on screens up to 640 px (Shop, Search, Cart with count, Orders, Account) with the current tab marked; no horizontal scroll at 360 px on the new pages. |

## Changes to existing behaviour

- `GET /api/categories` returns 8 categories; the shop and header menu list them. `tests/api/catalog.api.spec.ts` (category list) and `tests/e2e/admin.spec.ts` (Books filter now fills the 10-row page) were updated for this.
- The UI Lab CSV download asks for `limit=40`, so the exercise still produces 40 rows.
- Cart responses gain `priceChanges` and `saved`; order responses gain `payment.method` and, when relevant, `tracking`, `refunds`, `refunded`, `returns`, `guest`. `/api/me` returns `guest: true` only for guest sessions.
- The shop search input keeps its `searchbox` role (no `combobox` role) so existing locators work; it points to the suggestions list with `aria-controls` and `aria-activedescendant`.

## Tests added

| File | Tests |
| --- | --- |
| `tests/api/srs-phase2.api.spec.ts` | 13 |
| `tests/e2e/srs-phase2.spec.ts` | 12 |
| `tests/e2e/srs-phase2-mobile.spec.ts` (mobile project) | 2 |
| `tests/api/openapi-practice.api.spec.ts` | 3 |
| `tests/bugs/seeded-bugs.spec.ts` | +2 (BUG-09, BUG-10) |

Each new test buys its own high-stock product from the extended catalog, so repeated runs against one server do not sell out the items older tests rely on.

## Files

New: `server/catalog-extended.cjs`, `server/srs-account-routes.js`, `server/srs-order-routes.js`, `docs/api/openapi.practice.v0.2.json`, this report, and the test files above.

Changed: `server/api.js`, `server/store.js`, `server/catalog-metadata.cjs`, `server/srs-test-routes.js`, `web/index.html`, `web/css/srs.css`, `web/js/app.js`, `web/js/core.js`, `web/js/product-details.js`, `web/js/views/{shop,product,cart,checkout,account,auth,orders}.js`, `web/js/views/lab/files.js`, `web/pages/testing-guide.html`, `BUGS.md`, `docs/api/README.md`, `tests/api/catalog.api.spec.ts`, `tests/e2e/admin.spec.ts`, `tests/bugs/seeded-bugs.spec.ts`.

## Open points

- PostgreSQL mode has none of the Phase 2 server features (brands, facets, saved items, payment methods, guest checkout, account dashboard, tracking, returns, clock). `src/modules/admin/routes.ts` still accepts only the original 5 categories.
- Brands are fictional placeholders; product photos exist only for ids 1-40.
- Currency stays USD; cash on delivery and UPI are simulated like every other payment.
