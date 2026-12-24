import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import { CARDS, PRODUCTS, THREE_DS_CODE } from '../support/test-data';
import type { CheckoutPage } from '../pages/checkout-page';
import type { ShopApi } from '../support/shop-api';

async function openMockPay(page: Page, api: ShopApi, checkoutPage: CheckoutPage) {
  await api.addToCart(PRODUCTS.mug.id, 1);
  await checkoutPage.goto();
  await checkoutPage.fillAddress();
  await checkoutPage.continueToDelivery();
  await checkoutPage.continueToPayment();
  await page.getByRole('radio', { name: 'MockPay secure page (card or UPI)' }).check();
  await page.getByTestId('continue-review-gateway').click();
  await expect(page.getByTestId('review-method')).toHaveText('MockPay secure page (card or UPI)');
  const total = (await checkoutPage.summaryTotal.textContent())!.trim();
  await page.getByRole('checkbox', { name: /I agree to the terms of sale/ }).check();
  await page.getByRole('button', { name: /Continue to MockPay/ }).click();
  await expect(page).toHaveURL(/\/mockpay\/mps_/);
  await expect(page.getByTestId('mockpay-amount')).toHaveText(total);
}
async function payByCard(page: Page, number: string) {
  await page.getByLabel('Card number').fill(number);
  await page.getByLabel('Expiry (MM/YY)').fill('12/30');
  await page.getByLabel('CVV').fill('123');
  await page.getByTestId('mockpay-pay').click();
}

test('pays on the MockPay page and comes back to a confirmed order', async ({ page, api, checkoutPage }) => {
  await openMockPay(page, api, checkoutPage);
  const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(scan.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([]);
  await payByCard(page, CARDS.success);
  await expect(page).toHaveURL(/\/checkout\/complete\//);
  await expect(page.getByTestId('order-success')).toBeVisible();
  await expect(page.getByTestId('confirmation-method')).toContainText('MockPay');
  await expect(page.getByTestId('cart-badge')).toHaveText('0');
});

test('a declined card can be retried, and a protected card asks for a code', async ({ page, api, checkoutPage }) => {
  await openMockPay(page, api, checkoutPage);
  await page.getByTestId('mockpay-pay').click();
  await expect(page.getByLabel('Card number')).toBeFocused();
  await expect(page.getByLabel('Card number')).toHaveAccessibleDescription(/listed test cards/);

  await payByCard(page, CARDS.declined);
  await expect(page.getByTestId('mockpay-error')).toContainText('2 tries left');
  await payByCard(page, CARDS.threeDS);
  await expect(page.getByRole('heading', { name: 'Verify your payment' })).toBeVisible();
  await page.getByLabel('Verification code').fill('000000');
  await page.getByTestId('mockpay-confirm').click();
  await expect(page.locator('#code-error')).toHaveText('Wrong code. 2 tries left');
  await page.getByLabel('Verification code').fill(THREE_DS_CODE);
  await page.getByTestId('mockpay-confirm').click();
  await expect(page.getByTestId('order-success')).toBeVisible();
});

test('cancelling returns to the shop with the cart unchanged', async ({ page, api, checkoutPage }) => {
  await openMockPay(page, api, checkoutPage);
  await page.getByRole('button', { name: 'Cancel and return to VORTEX' }).click();
  await expect(page.getByRole('heading', { name: 'Payment cancelled' })).toBeVisible();
  await expect(page.getByTestId('payment-return')).toHaveAttribute('data-status', 'cancelled');
  await expect(page.getByTestId('cart-badge')).toHaveText('1');
  await page.getByTestId('retry-payment').click();
  await expect(page).toHaveURL(/\/checkout\/payment$/);
});

test('a slow UPI approval shows a waiting page first', async ({ page, api, checkoutPage }) => {
  await openMockPay(page, api, checkoutPage);
  await page.getByRole('radio', { name: 'UPI' }).check();
  await page.getByLabel('UPI ID').fill('pending@mockpay');
  await page.getByTestId('mockpay-pay').click();
  await expect(page.getByRole('heading', { name: 'Confirming your payment' })).toBeVisible();
  await expect(page.getByTestId('order-success')).toBeVisible({ timeout: 10_000 });
});

test('the order is created even when the shopper closes the tab', async ({ page, api, checkoutPage }) => {
  await openMockPay(page, api, checkoutPage);
  const id = new URL(page.url()).pathname.split('/').pop();
  const paid = page.waitForResponse(r => r.url().endsWith('/pay') && r.ok());
  await payByCard(page, CARDS.success);
  await paid;
  await page.close();
  await expect.poll(async () => (await (await api.get(`/payments/${id}`)).json()).status).toBe('paid');
});
