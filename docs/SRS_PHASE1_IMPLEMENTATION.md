# SRS Phase 1 — implementation report

Phase 1 of the Vortex Automation Playground SRS ("Store and Practice split") is implemented for **legacy memory mode**, with partial PostgreSQL support noted per requirement. Phase 2 is described in [SRS_PHASE2_IMPLEMENTATION.md](SRS_PHASE2_IMPLEMENTATION.md) and phase 3 in [SRS_PHASE3_IMPLEMENTATION.md](SRS_PHASE3_IMPLEMENTATION.md); phase 4 is not started.

Verified on 12 Dec 2026 (local, legacy memory mode, Chromium):

| Check | Result |
| --- | --- |
| Full Playwright suite (`api`, `chromium`, `mobile`, `bugs`, `global-state`) | 302 passed, 1 skipped (baseline before changes: 278 passed, 1 skipped) |
| New SRS tests, run 3 times each | 72 of 72 passed |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run test:workflows` | 26 of 26 passed |
| `npm run test:storefront-adapter` | 2 of 2 passed |
| PostgreSQL suites (`test:db`, `test:business:db`, `tests/postgres`) | Not run: no database was available |

## Requirement status

| ID | Status | Notes |
| --- | --- | --- |
| MODE-01 | Done (partial) | Store / Practice switch in footer and account menu; stored in `localStorage['vortex.mode']`. Not yet saved to the user profile on the server. |
| MODE-02 | Done | Store header: logo, Shop, Categories menu, Deals, search, wishlist, cart, account. Deals = `/shop?onSale=true` (legacy mode; PostgreSQL accepts the flag but has no sale field yet). |
| MODE-03 | Done (variant) | Tester links sit in a labelled "Practice" group in the header instead of a dropdown, so they stay one click away and existing tests that click "UI Lab" keep working. |
| MODE-04 | Done | Chaos panel hidden in Store mode, collapsed by default in Practice mode, Ctrl+Shift+K opens it in any mode. |
| MODE-05 | Done | Tester routes open by URL in both modes. |
| MODE-06 | Done | `?mode=store` / `?mode=practice` and the localStorage key, applied before first paint. |
| MODE-07 | Done (partial) | Language picker moved into the header as "English · USD". Currency is a label only; conversion is an open question. Mobile keeps it in the header, not the footer. |
| MODE-08 | Done | Store mode drops "QA" and practice wording (brand, tagline, accessible name, footer, hero note); the simulated-payment notice stays. Store tagline "Everyday finds. Delivered." is a placeholder until the owner picks one. |
| MODE-09 | Done | Cookie banner unchanged. |
| PDP-01 | Done | Brand, delivery estimate (business days, 14:00 cut-off), express / next-day windows, shipping and returns, highlights, category specs. Works in both modes (derived on the client). |
| PDP-02 | Done (legacy) | Every seeded product now has reviews (20 new seeded reviews; the original 60 are unchanged). Rating breakdown, star filter, sort, verified badge, helpful votes (`POST /api/products/:id/reviews/:reviewId/helpful`). PostgreSQL: summary, filter and sort work; helpful votes and verified flags are not implemented. |
| CART-05 | Already met | Server-side limits existed (1 to min(stock, 10)); BUG-06 still only in defect mode. |
| PAY-01 | Already met | 4-step checkout unchanged; all existing checkout tests pass. |
| PAY-03 | Done | Added 3-D Secure alias `4000 0000 0000 3220` and timeout card `4000 0000 0000 0119` (HTTP 504 after 10 s). The existing 3-D Secure card `4000 0027 6000 3184` still works. |
| PAY-04 | Done | Confirmation shows items, address, delivery estimate, payment brand and last 4 digits, and totals. |
| PAY-05 | Done (legacy) | `Idempotency-Key` header on `POST /api/checkout` (and through 3-D Secure). The checkout page sends one key per review screen. |
| MSG-01 | Done (legacy) | Emails for Processing, Shipped, Delivered and Cancelled join the existing order-confirmed email. PostgreSQL mode has no inbox page yet. |
| ORD-01 | Done (variant) | Kept the existing flow Placed → Processing → Shipped → Delivered with timestamps and auto-progress (default 15 s). The SRS names "Packed" and "Out for delivery"; renaming would change the PostgreSQL admin and many tests, so it is left for a decision. Added `POST /api/test/orders/:id/advance`. |
| TST-01 | Done | New controls have roles, names and kebab-case `data-testid`s. |
| TST-02 | Done | No existing test ID, route, API path, demo user, seeded bug or storage key was removed or renamed. |
| TST-03 | Done (legacy) | `POST /api/test/seed` builds cart, coupon and orders in a given status. |
| TST-04 | Done (legacy) | `POST /api/test/reset-me` clears only the caller's data. |
| TST-07 | Done | New "Automation reference" section in `web/pages/testing-guide.html`. |

All `/api/test/*` routes return 404 in production through the existing guard in `src/test-hooks/guard.js`.

## Decisions taken without the owner

1. Practice mode stays the default for every visitor, so existing tests and bookmarks behave as before.
2. Business moves to the Practice group in the header; Store mode shows it as "Sell on Vortex" in the footer.
3. The test-card numbers follow the ones the site already used, plus the two additions above.

## Files changed

| File | Change |
| --- | --- |
| `web/index.html` | Mode script before first paint, header (categories, deals, practice group, language picker), footer switch, stylesheets |
| `web/js/app.js` | Mode switching, categories menu, Ctrl+Shift+K, brand label per mode |
| `web/css/modes.css` | New: mode visibility rules, header layout |
| `web/css/srs.css` | New: product page, confirmation and timeline styles |
| `web/js/product-details.js` | New: brand, specs, highlights, delivery estimates |
| `web/js/views/product.js` | Delivery box, specs, highlights, review summary, filter, sort, helpful votes |
| `web/js/views/checkout.js` | Idempotency key, full confirmation page |
| `web/js/views/shop.js` | `onSale` filter key, practice-only hero note |
| `server/api.js` | `onSale` filter, helpful votes, verified reviews, test cards, idempotency, status emails |
| `server/store.js` | Extra seeded reviews, verified and helpful fields, new in-memory maps |
| `server/srs-test-routes.js` | New: `/api/test/seed`, `/api/test/orders/:id/advance`, `/api/test/reset-me` |
| `src/modules/catalog/routes.ts` | Accept `onSale` in the v2 product query |
| `web/pages/testing-guide.html` | Automation reference section |
| `tests/api/srs-phase1.api.spec.ts`, `tests/e2e/srs-phase1.spec.ts` | New: 24 tests |

## Not done

- Phases 2, 3 and 4 of the SRS.
- PostgreSQL parity for helpful votes, verified badges, idempotency, order emails and the test controls.
- Saving the mode choice to the user profile on the server.
