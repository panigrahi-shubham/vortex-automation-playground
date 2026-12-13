// SRS Phase 2 UI checks: catalog, cart, payments, guest checkout, account, orders, accessibility.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect, ShopApi } from '../support/fixtures';
import { PRODUCTS } from '../support/test-data';

const { mug, pragmaticTester: book } = PRODUCTS;
const LOW_STOCK = { id: 44, stock: 5 }; // every 11th id above 40 has 3-5 units
// Each test buys its own high-stock product, so repeated runs on one server do not sell out shared items.
const ITEMS = {
  herbPlanter: { id: 163, name: 'Herb Planter', price: 71.75 }, swimGoggles: { id: 166, name: 'Swim Goggles', price: 68.25 },
  rocket: { id: 172, name: 'Foam Rocket Launcher', price: 52.99 }, codeReview: { id: 178, name: 'The Code Review Book', price: 32.25 },
  kettlebell: { id: 150, name: 'Kettlebell 12kg', price: 28.25 }, towel: { id: 206, name: 'Sports Towel', price: 26.25 },
  primer: { id: 138, name: 'Release Engineering Primer', price: 39.25 }, drum: { id: 156, name: 'Toy Drum Kit', price: 68.99 },
  hotel: { id: 202, name: 'Insect Hotel', price: 18.25 }
};

async function axe(page: Page, include?: string) {
  // finish entry animations (e.g. a toast fading in) so colour contrast is measured on the final colours
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
  let scan = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (include) scan = scan.include(include);
  const { violations } = await scan.analyze();
  expect(violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([]);
}

test.describe('CAT / PDP: shop and product page', () => {
  test.use({ authAs: 'guest' });

  test('CAT-02 brand and sale facets filter the grid and show counts', async ({ page, shopPage }) => {
    await shopPage.goto('category=Sports');
    const brands = page.getByTestId('brand-facets');
    await expect(brands.getByRole('checkbox')).toHaveCount(4);
    const count = Number(await page.getByTestId('facet-count-brand-ironbark').innerText());
    await brands.getByRole('checkbox', { name: 'Ironbark' }).check();
    await expect(page).toHaveURL(/brand=Ironbark/);
    await expect(shopPage.resultsCount).toHaveText(`${count} products`);
    await page.getByTestId('filter-on-sale').check();
    await expect(page).toHaveURL(/onSale=true/);
    await expect(page.getByTestId('product-card').first().getByTestId('sale-badge')).toBeVisible();
  });

  test('CAT-03 suggestions after two letters, keyboard choice opens the product', async ({ page, shopPage }) => {
    await shopPage.goto();
    await shopPage.search.pressSequentially('y', { delay: 30 });
    await page.waitForTimeout(300);
    await expect(page.getByTestId('search-suggestions')).toBeHidden();
    await shopPage.search.pressSequentially('oga', { delay: 30 });
    const options = page.getByTestId('search-suggestion');
    await expect(options).toHaveText([/Yoga Leggings/, /Yoga Mat 6mm/]); // names A-Z
    await shopPage.search.press('ArrowDown');
    await shopPage.search.press('ArrowDown');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await shopPage.search.press('Enter');
    await expect(page).toHaveURL(/\/product\/\d+$/);
    await expect(page.getByTestId('product-title')).toHaveText('Yoga Mat 6mm');
  });

  test('CAT-03 a typo shows "Did you mean" and the link searches again', async ({ page, shopPage }) => {
    await shopPage.goto('q=wheelbarow');
    await expect(page.getByTestId('empty-results')).toBeVisible();
    await page.getByTestId('did-you-mean-link').click();
    await expect(page).toHaveURL(/q=wheelbarrow/);
    await expect(shopPage.cards).toHaveCount(1);
  });

  test('CAT-04 grid buttons say "Add to cart"', async ({ shopPage }) => {
    await shopPage.goto(`q=${encodeURIComponent(mug.name)}`);
    await expect(shopPage.card(mug.name).getByTestId('add-to-cart')).toHaveText('Add to cart');
  });

  test('PDP-05 five or fewer units show "only N left"; PDP-03 shows customers also bought', async ({ page, productPage }) => {
    await productPage.goto(LOW_STOCK.id);
    await expect(productPage.stock).toContainText(`only ${LOW_STOCK.stock} left`);
    const row = page.getByTestId('also-bought');
    await expect(row.getByRole('heading', { name: 'Customers also bought' })).toBeVisible();
    await expect(row.getByTestId('also-bought-product-card')).not.toHaveCount(0);
    await axe(page, '[data-testid=also-bought]');
  });
});

test.describe('CART: cart', () => {
  test('CART-01 save for later and move back to the cart', async ({ page, api, cartPage }) => {
    await api.addToCart(ITEMS.herbPlanter.id, 1);
    await api.addToCart(ITEMS.swimGoggles.id, 1);
    await cartPage.goto();
    await page.getByRole('button', { name: `Save ${ITEMS.herbPlanter.name} for later` }).click();
    const saved = page.getByTestId('saved-for-later');
    await expect(saved.getByTestId('saved-item')).toHaveCount(1);
    await expect(page.getByTestId('cart-item')).toHaveCount(1);
    await axe(page);
    await saved.getByRole('button', { name: `Move ${ITEMS.herbPlanter.name} to cart` }).click();
    await expect(page.getByTestId('cart-item')).toHaveCount(2);
    await expect(saved).toBeHidden();
  });

  test('CART-02 a price change must be accepted before checkout', async ({ page, api, cartPage }) => {
    await api.addToCart(ITEMS.rocket.id, 1);
    await ShopApi.ok(await api.post(`/test/cart/${ITEMS.rocket.id}/reprice`, { oldPrice: 9.99 }));
    await cartPage.goto();
    const notice = page.getByTestId('price-change-notice');
    await expect(notice).toContainText(ITEMS.rocket.name);
    await expect(notice.getByTestId('price-change-old')).toHaveText('$9.99');
    await expect(page.getByTestId('checkout-btn')).toBeDisabled();
    await notice.getByRole('button', { name: 'OK, keep the new prices' }).click();
    await expect(notice).toBeHidden();
    await expect(page.getByRole('link', { name: 'Proceed to checkout' })).toBeVisible();
  });
});

test.describe('PAY / ACC: checkout and account', () => {
  test('PAY-02 pay with UPI; cash on delivery explains its limit', async ({ page, api, checkoutPage }) => {
    await api.addToCart(ITEMS.codeReview.id, 1);
    await checkoutPage.goto();
    await checkoutPage.fillAddress();
    await checkoutPage.continueToDelivery();
    await checkoutPage.continueToPayment();
    const methods = page.getByTestId('payment-methods');
    await expect(methods.getByRole('radio', { name: 'Cash on delivery' })).toBeEnabled();
    await axe(page, '[data-testid=payment-methods]');
    await methods.getByRole('radio', { name: 'UPI (India only)' }).check();
    await page.getByTestId('upi-id').fill('rupesh@okbank');
    await page.getByTestId('continue-review-upi').click();
    await expect(page.getByTestId('review-method')).toHaveText('UPI');
    await checkoutPage.placeOrder();
    await expect(page.getByTestId('confirmation-method')).toContainText('rupesh@okbank');
  });

  test.describe('guest', () => {
    test.use({ authAs: 'guest' });
    test('ACC-01 guest checkout, then create an account from the confirmation page', async ({ page, checkoutPage, productPage }) => {
      await page.goto('/login?returnTo=%2Fshop');
      await page.getByTestId('continue-as-guest').click();
      await expect(page).toHaveURL('/shop');
      await productPage.goto(ITEMS.codeReview.id);
      await productPage.addToCartButton.click();
      await checkoutPage.goto();
      await expect(page.getByTestId('guest-checkout-note')).toBeVisible();
      await page.getByTestId('guest-email').fill(`guest_${Date.now()}@example.test`);
      await checkoutPage.fillAddress();
      await checkoutPage.continueToDelivery();
      await checkoutPage.continueToPayment();
      await expect(page.getByTestId('save-card')).toHaveCount(0); // guests cannot save cards
      await checkoutPage.fillPayment();
      await checkoutPage.continueToReview();
      await checkoutPage.placeOrder();
      const form = page.getByTestId('upgrade-form');
      await expect(form).toBeVisible();
      await axe(page, '[data-testid=guest-upgrade]');
      await expect(form.getByTestId('upgrade-email')).toHaveValue(/^guest_\d+@example\.test$/); // prefilled from checkout
      const username = `gm_${Date.now().toString(36)}`;
      await form.getByTestId('upgrade-username').fill(username);
      await form.getByTestId('upgrade-password').fill('Upgrade123');
      await form.getByTestId('upgrade-confirm').fill('Upgrade123');
      await form.getByTestId('upgrade-terms').check();
      await form.getByRole('button', { name: 'Create account' }).click();
      await expect(page.getByTestId('upgrade-success')).toContainText(username);
      await page.goto('/orders');
      await expect(page.getByTestId('order-row')).toHaveCount(1);
    });
  });

  test('ACC-02 dashboard, address book and saved cards', async ({ page, api }) => {
    await api.placeOrder([[ITEMS.kettlebell.id, 1]]);
    await page.goto('/account/dashboard');
    await expect(page.getByTestId('stat-orders')).toContainText('1');
    await expect(page.getByTestId('activity-item').first()).toContainText('placed');
    await axe(page);

    await page.getByTestId('account-tab-addresses').click();
    await page.getByTestId('add-address').click();
    const form = page.getByTestId('address-book-form');
    await form.getByTestId('addr-label').fill('Office');
    await form.getByTestId('addr-fullName').fill('Rupesh Kumar');
    await form.getByTestId('addr-line1').fill('2 Hitech City Road');
    await form.getByTestId('addr-city').fill('Hyderabad');
    await form.getByTestId('addr-phone').fill('9876543210');
    await form.getByTestId('addr-country').selectOption('IN');
    await form.getByTestId('addr-state').selectOption('Telangana');
    await form.getByTestId('addr-zip').fill('5000');
    await form.getByRole('button', { name: 'Save address' }).click();
    await expect(form.getByTestId('addr-zip-error')).toContainText('6 digits');
    await form.getByTestId('addr-zip').fill('500081');
    await form.getByRole('button', { name: 'Save address' }).click();
    const card = page.getByTestId('address-card');
    await expect(card).toHaveCount(1);
    await expect(card.getByTestId('address-default')).toBeVisible();
    await axe(page);
    await card.getByRole('button', { name: 'Delete Office address' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByTestId('no-addresses')).toBeVisible();

    await ShopApi.ok(await api.post('/me/cards', { cardNumber: '4242 4242 4242 4242', expiry: '11/31', cardName: 'Rupesh Kumar' }), 201);
    await page.getByTestId('account-tab-cards').click();
    await expect(page.getByTestId('saved-card-last4')).toHaveText('4242');
    await axe(page);
    await page.getByRole('button', { name: 'Remove Visa ending in 4242' }).click();
    await expect(page.getByTestId('no-cards')).toBeVisible();
  });
});

test.describe('ORD: order page', () => {
  test('ORD-02 tracking and ORD-03 cancel some items from the order page', async ({ page, api }) => {
    const { orders: [shipped] } = await ShopApi.ok(await api.post('/test/seed', { orders: [{ status: 'Shipped', items: [{ productId: ITEMS.towel.id, qty: 1 }] }] }), 201);
    await page.goto(`/orders/${shipped.id}`);
    await expect(page.getByTestId('tracking-number')).toHaveText(shipped.tracking.trackingNumber);
    await expect(page.getByTestId('tracking-event').first()).toContainText('Picked up by');
    await axe(page);

    const open = await api.placeOrder([[ITEMS.towel.id, 2], [ITEMS.primer.id, 1]]);
    await page.goto(`/orders/${open.id}`);
    await page.getByTestId('cancel-items').click();
    const modal = page.getByTestId('cancel-items-modal');
    await modal.getByRole('combobox', { name: `Quantity of ${ITEMS.towel.name}` }).selectOption('1');
    await modal.getByRole('button', { name: 'Cancel selected items' }).click();
    await expect(page.getByTestId('item-cancelled')).toHaveText('1 cancelled');
    await expect(page.getByTestId('refund-row')).toContainText(`$${(Math.round(ITEMS.towel.price * 1.08 * 100) / 100).toFixed(2)}`);
  });

  test('ORD-04 request a return within 30 days', async ({ page, api }) => {
    const { orders: [o] } = await ShopApi.ok(await api.post('/test/seed', { orders: [{ status: 'Delivered', items: [{ productId: ITEMS.hotel.id, qty: 1 }] }] }), 201);
    await page.goto(`/orders/${o.id}`);
    await expect(page.getByTestId('return-window')).toContainText('Returns are free until');
    await page.getByTestId('return-items').click();
    const modal = page.getByTestId('return-modal');
    await modal.getByRole('combobox', { name: `Quantity of ${ITEMS.hotel.name}` }).selectOption('1');
    await modal.getByRole('button', { name: 'Request return' }).click();
    await expect(modal.getByTestId('pick-error')).toHaveText('Choose a reason for the return');
    await modal.getByLabel('Reason').selectOption('Does not fit');
    await modal.getByRole('button', { name: 'Request return' }).click();
    await expect(page.getByTestId('return-status')).toHaveText('Requested');

    await ShopApi.ok(await api.post('/test/clock', { advanceDays: 40 }));
    await page.reload();
    await expect(page.getByTestId('return-window')).toContainText('The return window closed');
    await expect(page.getByTestId('return-items')).toHaveCount(0);
  });
});
