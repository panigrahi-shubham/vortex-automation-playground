// Home page, the search box in the site header, and the header at narrow desktop widths.
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../support/fixtures';
import { PRODUCTS } from '../support/test-data';

const { robotKit, mug } = PRODUCTS;

test.describe('Home page (guest)', () => {
  test.use({ authAs: 'guest' });

  test('shows categories, deals, top rated and new products', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Made to be left out on the shelf.');
    await expect(page.getByTestId('home-categories').getByRole('link')).toHaveCount(8);
    await expect(page.getByTestId('home-delivery')).toHaveText('Free standard delivery over $100');
    const deals = page.getByTestId('home-deals');
    await expect(deals.getByTestId('product-card')).toHaveCount(4);
    await expect(deals.getByTestId('sale-badge')).toHaveText(Array(4).fill(/^\d+% off$/));
    await expect(page.getByTestId('home-rated').getByTestId('product-card')).toHaveCount(4);
    await expect(page.getByTestId('new-product')).toHaveCount(6);
    await expect(page.getByTestId('home-recent')).toHaveCount(0);
  });

  test('category tile opens the filtered shop, and the logo comes back home', async ({ page, shopPage }) => {
    await page.goto('/');
    await page.getByTestId('home-categories').getByRole('link', { name: 'Books' }).click();
    await expect(page).toHaveURL('/shop?category=Books');
    await shopPage.waitForGrid();
    await page.getByTestId('brand').click();
    await expect(page).toHaveURL('/');
  });

  test('recently viewed lists the last opened product first', async ({ page, productPage }) => {
    for (const { id, name } of [mug, robotKit]) {
      await productPage.goto(id);
      await expect(productPage.title).toHaveText(name);
    }
    await page.goto('/');
    await expect(page.getByTestId('recent-product')).toContainText([robotKit.name, mug.name]);
  });

  test('a failed load shows an error with a working retry', async ({ page }) => {
    await page.route(/\/api\/(products|categories)/, route => route.abort('internetdisconnected'));
    await page.goto('/');
    await expect(page.getByTestId('error-state')).toBeVisible();
    await page.unroute(/\/api\/(products|categories)/);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId('home-deals').getByTestId('product-card')).toHaveCount(4);
  });

  for (const theme of ['light', 'dark']) {
    test(`has no WCAG A/AA violations in the ${theme} theme`, async ({ page }) => {
      await page.addInitScript(value => localStorage.setItem('shoplab.theme', value), theme);
      await page.goto('/');
      await expect(page.getByTestId('new-product')).toHaveCount(6);
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([]);
    });
  }
});

test('add to cart works from a home page card', async ({ page, app }) => {
  await page.goto('/');
  await page.getByTestId('home-deals').getByTestId('add-to-cart').first().click();
  await expect(app.cartBadge).toHaveText('1');
});

test('header search works away from the shop: Enter searches, a suggestion opens the product', async ({ page, shopPage }) => {
  await page.goto('/orders');
  await shopPage.searchFor(mug.name);
  await expect(page).toHaveURL(/\/shop\?q=Ceramic/);
  await expect(shopPage.search).toHaveValue(mug.name);
  await expect(shopPage.card(mug.name)).toBeVisible();

  await page.goto('/orders');
  await shopPage.search.pressSequentially('yoga', { delay: 30 });
  await page.getByTestId('search-suggestion').filter({ hasText: 'Yoga Mat 6mm' }).click();
  await expect(page.getByTestId('product-title')).toHaveText('Yoga Mat 6mm');
  await expect(shopPage.search).toHaveValue('');
});

test('the header fits at common desktop widths', async ({ page }) => {
  await page.goto('/cart');
  await expect(page.getByTestId('user-name')).not.toBeEmpty();
  for (const width of [1366, 1100, 1024, 800]) {
    await page.setViewportSize({ width, height: 800 });
    const outside = await page.locator('.site-header').evaluate(header => [...header.querySelectorAll('a, button, select, input')]
      .filter(el => el.checkVisibility() && el.getBoundingClientRect().right > window.innerWidth).map(el => (el as HTMLElement).dataset.testid));
    expect(outside, `header items cut off at ${width}px`).toEqual([]);
  }
});
