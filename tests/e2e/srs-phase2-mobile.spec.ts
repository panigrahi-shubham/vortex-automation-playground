// SRS NFR-04 (runs in the `mobile` project): bottom tab bar and no horizontal scroll at 360 px.
import { test, expect, ShopApi } from '../support/fixtures';
import { PRODUCTS } from '../support/test-data';

test.use({ viewport: { width: 360, height: 740 } });

test('the tab bar navigates, marks the current tab and mirrors the cart count', async ({ page, api }) => {
  await api.addToCart(PRODUCTS.mug.id, 2);
  await page.goto('/shop');
  const bar = page.getByRole('navigation', { name: 'Quick links' });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('link', { name: /Shop/ })).toHaveAttribute('aria-current', 'page');
  await expect(bar.getByTestId('tab-bar-cart-count')).toHaveText('2');
  await bar.getByRole('link', { name: /Cart/ }).tap();
  await expect(page).toHaveURL('/cart');
  await expect(bar.getByRole('link', { name: /Cart/ })).toHaveAttribute('aria-current', 'page');
  await bar.getByRole('link', { name: 'Account' }).tap();
  await expect(page.getByTestId('dashboard-stats')).toBeVisible();
  await bar.getByRole('link', { name: 'Search' }).tap();
  await expect(page.getByTestId('search')).toBeFocused();
});

test('new phase 2 pages have no horizontal scroll at 360 px', async ({ page, api }) => {
  const { orders: [o] } = await ShopApi.ok(await api.post('/test/seed', { orders: [{ status: 'Shipped', items: [{ productId: PRODUCTS.mug.id, qty: 1 }] }], cart: [{ productId: PRODUCTS.pragmaticTester.id, qty: 1 }] }), 201);
  for (const path of ['/shop?category=Garden', '/product/44', '/cart', '/checkout/address', '/account/dashboard', '/account/addresses', '/account/cards', `/orders/${o.id}`]) {
    await page.goto(path);
    await expect(page.locator('#app')).not.toBeEmpty();
    await expect(page.getByTestId('loader')).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect.soft(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
  }
});
