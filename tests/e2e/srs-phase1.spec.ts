// SRS Phase 1 UI checks: Store and Practice modes, header, product page details, confirmation page.
import { test, expect, ShopApi } from '../support/fixtures';
import { ADDRESS, PAYMENT, PRODUCTS } from '../support/test-data';

const { robotKit, mug, outOfStock } = PRODUCTS;
const TESTER_LINKS = ['nav-lab', 'vortex-nav-showroom', 'nav-business', 'nav-mailbox', 'nav-docs'];

test.describe('MODE: Store and Practice modes', () => {
  test.use({ authAs: 'guest' });

  test('practice is the default and shows the tester links and the Chaos panel', async ({ page }) => {
    await page.goto('/shop');
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'practice');
    for (const id of TESTER_LINKS) await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId('chaos-panel')).toBeVisible();
    await expect(page.getByTestId('chaos-panel')).not.toHaveAttribute('open', '');
  });

  test('?mode=store hides tester links, Chaos panel and QA wording, and is remembered', async ({ page }) => {
    await page.goto('/shop?mode=store');
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'store');
    for (const id of TESTER_LINKS) await expect(page.getByTestId(id)).toBeHidden();
    await expect(page.getByTestId('chaos-panel')).toBeHidden();
    await expect(page.getByTestId('brand')).not.toContainText('QA', { useInnerText: true });
    await expect(page.getByTestId('brand')).toHaveAccessibleName('Vortex home');
    await expect(page.getByTestId('simulated-notice')).toHaveText('All payments are simulated.');
    await expect(page.getByTestId('nav-categories-btn')).toBeVisible();
    await expect(page.getByTestId('nav-deals')).toBeVisible();
    await page.goto('/cart');
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'store');
  });

  test('the footer switch toggles the mode without a reload and survives a reload', async ({ page }) => {
    await page.goto('/shop');
    await page.evaluate(() => { (window as unknown as { marker: number }).marker = 1; });
    await page.getByTestId('mode-toggle').click();
    await expect(page.getByTestId('mode-toggle')).toHaveText('Switch to Practice mode');
    await expect(page.getByTestId('nav-lab')).toBeHidden();
    expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'store');
    await page.getByTestId('mode-toggle').click();
    await expect(page.getByTestId('nav-lab')).toBeVisible();
  });

  test('Ctrl+Shift+K opens the Chaos panel in Store mode; Ctrl+K still opens search', async ({ page }) => {
    await page.goto('/shop?mode=store');
    await expect(page.getByTestId('chaos-panel')).toBeHidden();
    await page.keyboard.press('Control+Shift+K');
    await expect(page.getByTestId('chaos-panel')).toBeVisible();
    await expect(page.getByTestId('chaos-latency')).toBeVisible();
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('palette')).toBeVisible();
  });

  test('tester pages stay reachable by URL in Store mode', async ({ page }) => {
    await page.goto('/lab?mode=store');
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'store');
    await expect(page.getByRole('heading', { name: 'UI Lab', level: 1 })).toBeVisible();
  });

  test('categories menu and Deals link filter the shop', async ({ page, shopPage }) => {
    await page.goto('/shop?mode=store');
    await page.getByTestId('nav-categories-btn').click();
    await page.getByTestId('nav-categories-menu').getByRole('link', { name: 'Books' }).click();
    await expect(page).toHaveURL(/category=Books/);
    await expect.poll(async () => [...new Set(await shopPage.cards.locator('.cat').allTextContents())]).toEqual(['Books']);
    await page.getByTestId('nav-deals').click();
    await expect(page).toHaveURL(/onSale=true/);
    await expect.poll(async () => {
      const count = await shopPage.cards.count();
      return count > 0 && count === await shopPage.cards.getByTestId('sale-badge').count();
    }).toBe(true);
  });

  test('the language and currency picker sits in the header on store pages', async ({ page }) => {
    await page.goto('/shop');
    await expect(page.locator('.site-header').getByTestId('vortex-language')).toBeVisible();
    await expect(page.getByTestId('vortex-language').locator('option:checked')).toHaveText('English · USD');
  });
});

test.describe('PDP: product page details', () => {
  test.use({ authAs: 'guest' });

  test('shows brand, delivery estimate, shipping and returns, highlights and specs', async ({ page, productPage }) => {
    await productPage.goto(robotKit.id);
    await expect(page.getByTestId('product-brand')).not.toBeEmpty();
    await expect(page.getByTestId('delivery-estimate')).toContainText(/Arrives by \w{3},? \d{1,2} \w{3}/);
    await expect(page.getByTestId('returns-summary')).toHaveText('Free returns within 30 days of delivery.');
    await expect(page.getByTestId('product-highlights').locator('li')).toHaveCount(3);
    await productPage.openTab('Specifications');
    await expect(page.getByTestId('panel-specs').getByRole('rowheader', { name: 'Brand' })).toBeVisible();
    await expect(page.getByTestId('panel-specs').getByRole('rowheader', { name: 'Recommended age' })).toBeVisible();
  });

  test('out-of-stock products say they are unavailable instead of a delivery date', async ({ page, productPage }) => {
    await productPage.goto(outOfStock.id);
    await expect(page.getByTestId('delivery-estimate')).toContainText('Currently unavailable');
  });

  test('review summary, star filter and sort', async ({ page, productPage }) => {
    await productPage.goto(robotKit.id);
    await productPage.openTab(/Reviews/);
    await expect(page.getByTestId('review-average')).toHaveText(/^\d\.\d$/);
    const total = await page.getByTestId('review').count();
    expect(total).toBeGreaterThan(0);
    const fives = Number(await page.getByTestId('review-count-5').innerText());
    await page.getByTestId('review-filter').selectOption('5');
    await expect(page.getByTestId('review')).toHaveCount(fives);
    await page.getByTestId('review-filter').selectOption('');
    await page.getByTestId('review-sort').selectOption('lowest');
    const ratings = await page.getByTestId('review').locator('.stars').evaluateAll(els => els.map(e => (e.textContent || '').split('★').length - 1));
    expect(ratings).toEqual([...ratings].sort((a, b) => a - b));
  });
});

test('PDP-02: a signed-in shopper can mark a review helpful once', async ({ page, productPage }) => {
  await productPage.goto(robotKit.id);
  await productPage.openTab(/Reviews/);
  const first = page.getByTestId('review').first();
  const before = Number((await first.getByTestId('review-helpful-count').innerText()).split(' ')[0]);
  await first.getByTestId('review-helpful').click();
  await expect(page.getByText('Thanks for your feedback')).toBeVisible();
  const id = await first.getAttribute('data-review-id');
  await expect(page.locator(`[data-review-id="${id}"]`).getByTestId('review-helpful-count')).toHaveText(`${before + 1} found this helpful`);
});

test('PAY-04: the confirmation page shows items, address, delivery, payment and totals', async ({ api, page }) => {
  await api.addToCart(mug.id, 2);
  const order = await ShopApi.ok(await api.post('/checkout', { address: ADDRESS, payment: PAYMENT() }), 201);
  await page.goto(`/checkout/complete/${order.id}`);
  await expect(page.getByTestId('order-id')).toHaveText(order.id);
  await expect(page.getByTestId('confirmation-item')).toHaveText(new RegExp(`${mug.name} × 2`));
  await expect(page.getByTestId('confirmation-address')).toContainText(ADDRESS.fullName);
  await expect(page.getByTestId('confirmation-address')).toContainText(ADDRESS.city);
  await expect(page.getByTestId('confirmation-estimate')).toContainText('Arrives by');
  await expect(page.getByTestId('confirmation-last4')).toHaveText('4242');
  await expect(page.getByTestId('confirmation-totals')).toContainText(`$${order.total.toFixed(2)}`);
});

test('PAY-05: double-clicking Place order creates one order', async ({ api, page, checkoutPage }) => {
  await api.addToCart(mug.id);
  await checkoutPage.goto();
  await checkoutPage.fillAddress();
  await checkoutPage.continueToDelivery();
  await checkoutPage.continueToPayment();
  await checkoutPage.fillPayment();
  await checkoutPage.continueToReview();
  await page.getByTestId('accept-terms').check();
  await page.getByTestId('place-order').dblclick();
  await expect(page.getByTestId('order-success')).toBeVisible();
  await expect.poll(async () => (await ShopApi.ok(await api.get('/orders'))).length).toBe(1);
});
