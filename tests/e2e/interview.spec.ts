import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../support/fixtures';

test.use({ authAs: 'guest' });

test('search, topic and progress filters narrow the questions and survive a reload', async ({ page }) => {
  await page.goto('/interview');
  const shown = page.getByTestId('question').filter({ visible: true });
  const total = await shown.count();
  expect(total).toBeGreaterThan(25);

  await page.getByLabel('Find a question').fill('iframe');
  await expect(shown.filter({ hasText: 'How do you work inside an iframe?' })).toHaveCount(1);
  expect(await shown.count()).toBeLessThan(5);
  await page.getByLabel('Find a question').fill('nothing matches this');
  await expect(page.getByTestId('interview-status')).toHaveText('No questions match. Try another word or topic.');
  await page.getByLabel('Find a question').fill('');

  await page.getByLabel('Topic').selectOption('Payments');
  await expect(shown).toHaveCount(3);
  await page.getByLabel('Topic').selectOption('All topics');

  await page.getByLabel('I can answer this: Are retries a fix for flaky tests?').check();
  await page.reload();
  await expect(page.getByLabel('I can answer this: Are retries a fix for flaky tests?')).toBeChecked();
  await page.getByLabel('Only what I still need to learn').check();
  await expect(shown).toHaveCount(total - 1);
});

test('an answer opens with code and leads to its exercise', async ({ page }) => {
  await page.goto('/interview');
  const question = page.getByTestId('question').filter({ hasText: 'How do you test a Three.js or canvas app' });
  await question.locator('summary').click();
  await expect(question.locator('pre')).toContainText('vortex3d.locate');
  await question.getByRole('link', { name: '3D model exercise' }).click();
  await expect(page).toHaveURL('/lab/three-model');
  await expect(page.getByRole('button', { name: 'Open 3D robot' })).toBeVisible();
});

test('every Vortex link on the page opens a real page', async ({ page }) => {
  await page.goto('/interview');
  const links = await page.getByTestId('interview').locator('a[href^="/"]').evaluateAll(all => [...new Set(all.map(a => a.getAttribute('href')!))]);
  expect(links.length).toBeGreaterThan(20);
  for (const link of links) {
    await page.goto(link);
    await expect(page.locator('main h1, main h2').first(), link).toBeVisible();
    await expect(page.getByTestId('not-found'), link).toHaveCount(0);
  }
});

test('the page is accessible with an answer open, and fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/interview');
  await page.getByTestId('question').first().locator('summary').click();
  const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(scan.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
