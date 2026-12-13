// SRS Phase 3 UI checks: seller dashboard (SEL-01..03), message center across two accounts (MSG-02),
// the login rate limit (DIS-01) and accessibility of the new pages.
import AxeBuilder from '@axe-core/playwright';
import type { Browser, Page } from '@playwright/test';
import { test, expect, ShopApi } from '../support/fixtures';
import { PASSWORD, PNG_1PX, PRODUCTS, USERS, uniqueName } from '../support/test-data';

/** A second browser signed in as another account, like a seller or support agent working at the same time. */
async function signedIn(browser: Browser, baseURL: string, username: string) {
  const context = await browser.newContext({ baseURL });
  const { token, user } = await (await context.request.post('/api/login', { data: { username, password: PASSWORD } })).json();
  await context.addInitScript(([t, u]) => {
    localStorage.setItem('shoplab.cookies', 'accepted');
    localStorage.setItem('shoplab.token', t);
    localStorage.setItem('shoplab.user', u);
  }, [token, JSON.stringify(user)]);
  return { page: await context.newPage(), token: token as string, close: () => context.close() };
}
async function axe(page: Page, include: string) {
  // finish entry animations (e.g. a toast fading in) so colour contrast is measured on the final colours
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include(include).analyze();
  expect(r.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`)).toEqual([]);
}
const sku = () => `UI-${uniqueName().replace(/[^a-z0-9]/gi, '').slice(-10).toUpperCase()}`;
const image = { name: 'cover.png', mimeType: 'image/png', buffer: PNG_1PX };

test.describe('SEL: seller dashboard', () => {
  test('SEL-01 a seller adds a product with an image and variants, and it is in the shop', async ({ browser, baseURL, page }) => {
    const seller = await signedIn(browser, baseURL!, USERS.seller);
    const s = seller.page, name = `Desk Mat ${uniqueName()}`, code = sku();
    await s.goto('/seller/new');
    await s.getByTestId('product-name-input').fill(name);
    await s.getByTestId('publish-product').click();
    await expect(s.getByTestId('editor-errors')).toContainText('5 fields need attention before publishing');

    await s.getByTestId('product-description-input').fill('A felt desk mat sized for a keyboard and mouse.');
    await s.getByTestId('product-category-select').selectOption('Home');
    await s.getByTestId('image-input').setInputFiles(image);
    await expect(s.getByTestId('image-tile')).toHaveCount(1);
    await s.getByTestId('sku-input').fill(code);
    await s.getByTestId('option-name-input').fill('Colour');
    for (const v of ['Grey', 'Navy']) { await s.getByTestId('option-value-input').fill(v); await s.getByTestId('add-option-value').click(); }
    await s.getByTestId('variant-price').nth(0).fill('24');
    await s.getByTestId('variant-price').nth(1).fill('26');
    await s.getByTestId('variant-stock').nth(0).fill('8');
    await s.getByTestId('variant-stock').nth(1).fill('3');
    await expect(s.getByTestId('readiness-summary')).toHaveText('7 of 7 done');
    await expect(s.getByTestId('preview-price')).toHaveText('$24.00');
    await s.getByTestId('publish-product').click();
    await expect(s).toHaveURL(/\/seller$/);
    await expect(s.getByTestId('seller-product').filter({ hasText: name }).getByTestId('seller-product-status')).toHaveText('Active');

    // the shopper sees it on the next page load and must choose a colour
    await page.goto(`/shop?q=${encodeURIComponent(name)}`);
    await page.getByRole('link', { name }).first().click();
    await expect(page.getByTestId('seller-name')).toHaveText('Keyhaus Store');
    await page.getByTestId('add-to-cart').click();
    await expect(page.getByTestId('option-error')).toHaveText('Please choose a colour');
    await page.getByText('Navy · $26.00').click();
    await expect(page.getByTestId('product-price')).toContainText('$26.00');
    await page.getByTestId('add-to-cart').click();
    await page.goto('/cart');
    await expect(page.getByTestId('cart-item-variant')).toHaveText('Navy');
    await seller.close();
  });

  test('SEL-02 delete asks for the SKU, and Undo brings the product back', async ({ browser, baseURL, request }) => {
    const seller = await signedIn(browser, baseURL!, USERS.seller);
    const api = new ShopApi(request, seller.token);
    const up = await ShopApi.ok(await request.post(`/api/uploads?name=a.png`, { headers: { ...api.headers(), 'Content-Type': 'image/png' }, data: PNG_1PX }), 201);
    const p = await ShopApi.ok(await api.post('/seller/products', { name: `Trail Bottle ${uniqueName()}`, description: 'A steel bottle that keeps water cold.', category: 'Home', images: [up.id], price: 18, sku: sku(), stock: 20, status: 'published' }), 201);
    const s = seller.page;
    await s.goto('/seller');
    const card = s.getByTestId('seller-product').filter({ hasText: p.name });
    await card.getByTestId('delete-product').click();
    const dialog = s.getByTestId('delete-dialog');
    await expect(dialog.getByRole('heading')).toHaveText(`Delete "${p.name}"?`);
    await expect(dialog.getByTestId('delete-confirm')).toBeDisabled();
    await dialog.getByTestId('delete-confirm-input').fill(p.sku);
    await dialog.getByTestId('delete-confirm').click();
    await expect(card).toHaveCount(0);
    await expect((await request.get(`/api/products/${p.id}`)).status()).toBe(404);
    await s.getByTestId('undo-delete').click();
    await expect(card.getByTestId('seller-product-status')).toHaveText('Active');
    await expect((await request.get(`/api/products/${p.id}`)).status()).toBe(200);
    await seller.close();
  });

  test('SEL-03 shoppers cannot open the seller dashboard, and sellers cannot edit other sellers\' products', async ({ browser, baseURL, page }) => {
    await page.goto('/seller');
    await expect(page.getByTestId('seller-required')).toBeVisible();
    const other = await signedIn(browser, baseURL!, USERS.sellerTwo);
    await other.page.goto(`/seller/products/${PRODUCTS.earbuds.id}`);
    await expect(other.page.getByTestId('seller-edit-error')).toContainText('Not your product');
    await other.close();
  });
});

test.describe('MSG-02: message center', () => {
  test('a buyer messages a seller from the product page and sees the reply as unread', async ({ browser, baseURL, page }) => {
    await page.goto(`/product/${PRODUCTS.keyboard.id}`);
    await page.getByTestId('contact-seller').click();
    const dialog = page.getByTestId('new-message-dialog');
    await expect(dialog.getByTestId('new-product')).toContainText(PRODUCTS.keyboard.name);
    const question = `Which switches does it use? ${uniqueName()}`;
    await dialog.getByTestId('new-body').fill(question);
    await dialog.getByTestId('new-send').click();
    await expect(page).toHaveURL(/\/messages\/THR-\d+$/);
    const threadId = page.url().split('/').pop()!;
    await expect(page.getByTestId('message-body')).toHaveText(question);

    const seller = await signedIn(browser, baseURL!, USERS.seller);
    await seller.page.goto(`/messages/${threadId}`);
    await expect(seller.page.getByTestId('thread-subject')).toHaveText(`About ${PRODUCTS.keyboard.name}`);
    await seller.page.getByTestId('attach-input').setInputFiles(image);
    await expect(seller.page.getByTestId('pending-attachment')).toContainText('cover.png');
    await seller.page.getByTestId('message-input').fill('Brown tactile switches.');
    await seller.page.getByTestId('message-input').press('Enter');
    await expect(seller.page.getByTestId('message')).toHaveCount(2);
    await seller.close();

    await page.goto('/messages');
    const item = page.getByTestId('thread-item').filter({ has: page.locator(`[data-thread-id="${threadId}"]`) }).or(page.locator(`[data-thread-id="${threadId}"]`));
    await expect(item.getByTestId('thread-unread')).toHaveText('1');
    await page.getByTestId('user-menu').click();
    await expect(page.getByTestId('messages-unread-count')).toHaveText('1');
    await page.keyboard.press('Escape');
    await item.click();
    await expect(page.getByTestId('message-attachment').locator('img')).toHaveJSProperty('complete', true);
    await expect(page.getByTestId('message-body').last()).toHaveText('Brown tactile switches.');
    await expect(page.locator(`[data-thread-id="${threadId}"]`).getByTestId('thread-unread')).toHaveCount(0);
  });

  test('"Get help" on an order opens a support thread that shows the order', async ({ page, api }) => {
    const { orders: [order] } = await ShopApi.ok(await api.post('/test/seed', { orders: [{ status: 'Processing', items: [{ productId: 181, qty: 1 }] }] }), 201);
    await page.goto(`/orders/${order.id}`);
    await page.getByTestId('order-get-help').click();
    const dialog = page.getByTestId('new-message-dialog');
    await expect(dialog.getByTestId('new-order')).toHaveValue(order.id);
    await dialog.getByTestId('new-body').fill('Can I change the delivery address?');
    await dialog.getByTestId('new-send').click();
    await expect(page.getByTestId('thread-subject')).toHaveText(`Order ${order.id}`);
    await expect(page.getByTestId('thread-order-id')).toHaveText(order.id);
    await expect(page.getByTestId('thread-order-status')).toHaveText('Processing');
    await expect(page.getByTestId('system-note')).toContainText('A member of the support team will reply here');
    await page.getByTestId('message-filter-sellers').click();
    await expect(page.getByTestId('threads-empty')).toBeVisible();
  });
});

test.describe('DIS-01: login rate limit', () => {
  test.use({ authAs: 'guest' });
  test('?disrupt=login-rate-limit pauses sign-in after five failures and says when to retry', async ({ page, apiContext }) => {
    const user = await new ShopApi(apiContext).createUser();
    await page.goto('/login?disrupt=login-rate-limit');
    for (let i = 1; i <= 5; i++) {
      await page.getByTestId('username').fill(user.username);
      await page.getByTestId('password').fill('wrong-password');
      await page.getByTestId('login-btn').click();
      await expect(page.getByTestId('login-error')).toContainText(i < 5 ? `${5 - i} attempt` : 'Sign-in is now paused for 5 minutes');
    }
    await page.getByTestId('password').fill(user.password);
    await page.getByTestId('login-btn').click();
    await expect(page.getByTestId('login-error')).toContainText('Too many failed sign-in attempts. Try again in 5 minutes');
  });
});

test.describe('accessibility', () => {
  test('the message center and the product editor have no WCAG A/AA violations', async ({ browser, baseURL, page, api }) => {
    await ShopApi.ok(await api.post('/messages/threads', { kind: 'support', body: 'Hello' }), 201);
    await page.goto('/messages');
    await page.getByTestId('thread-item').first().click();
    await expect(page.getByTestId('message-log')).toBeVisible();
    await axe(page, '[data-testid=message-center]');
    const seller = await signedIn(browser, baseURL!, USERS.seller);
    await seller.page.goto('/seller/new');
    await expect(seller.page.getByTestId('product-form')).toBeVisible();
    await axe(seller.page, '#app');
    await seller.page.goto('/seller');
    await expect(seller.page.getByTestId('seller-product').first()).toBeVisible();
    await axe(seller.page, '#app');
    await seller.close();
  });
});
