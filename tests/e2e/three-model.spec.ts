import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';

test.use({ authAs: 'guest' });

type Vortex3d = { locate(part: string): { x: number; y: number; clickable: boolean } };
const locate = (page: Page, part: string) =>
  page.evaluate(name => (window as unknown as { vortex3d: Vortex3d }).vortex3d.locate(name), part);

async function openRobot(page: Page) {
  await page.goto('/lab/three-model');
  await page.getByRole('button', { name: 'Open 3D robot' }).click();
  await expect(page.getByTestId('robot-stage')).toHaveAttribute('data-ready', 'true');
}

test('clicking the canvas selects the part under the mouse', async ({ page }) => {
  await openRobot(page);
  const status = page.getByTestId('robot-status');
  for (const part of ['Head', 'Left arm', 'Right leg']) {
    const point = await locate(page, part);
    expect(point.clickable, part).toBe(true);
    await page.mouse.click(point.x, point.y);
    await expect(status).toHaveText(`${part} selected`);
  }
  const box = (await page.getByTestId('robot-canvas').boundingBox())!;
  await page.mouse.click(box.x + 5, box.y + 5);
  await expect(status).toHaveText('No part selected');
});

test('the backpack is hidden behind the body until the robot is dragged round', async ({ page }) => {
  await openRobot(page);
  expect((await locate(page, 'Backpack')).clickable).toBe(false);
  const box = (await page.getByTestId('robot-canvas').boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 60, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 60 + 360, y, { steps: 8 }); // 2 pixels turn it 1 degree
  await page.mouse.up();
  await expect(page.getByTestId('robot-stage')).toHaveAttribute('data-rotation', '180');
  await expect(page.getByTestId('robot-status')).toHaveText('No part selected');
  const backpack = await locate(page, 'Backpack');
  expect(backpack.clickable).toBe(true);
  await page.mouse.click(backpack.x, backpack.y);
  await expect(page.getByTestId('robot-status')).toHaveText('Backpack selected');
});

test('zoom, colour, part and reset work from the controls', async ({ page }) => {
  await openRobot(page);
  const stage = page.getByTestId('robot-stage');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.getByTestId('robot-zoom')).toHaveText('110%');
  await page.getByTestId('robot-canvas').hover();
  await page.mouse.wheel(0, 100);
  await expect(page.getByTestId('robot-zoom')).toHaveText('100%');
  await page.getByLabel('Colour').selectOption('Slate');
  await expect(stage).toHaveAttribute('data-colour', 'slate');
  await page.getByLabel('Turn', { exact: true }).fill('90');
  await expect(stage).toHaveAttribute('data-rotation', '90');
  await page.getByLabel('Part', { exact: true }).selectOption('Backpack');
  await expect(page.getByTestId('robot-status')).toHaveText('Backpack selected');
  const scan = await new AxeBuilder({ page }).include('[data-testid=robot-dialog]').analyze();
  expect(scan.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([]);
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(stage).toHaveAttribute('data-rotation', '0');
  await expect(stage).toHaveAttribute('data-colour', 'forest');
  await expect(stage).toHaveAttribute('data-selected', '');
});

test('closing the modal removes the model and returns focus; it opens again clean', async ({ page }) => {
  await openRobot(page);
  await page.getByLabel('Part', { exact: true }).selectOption('Head');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('robot-dialog')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Open 3D robot' })).toBeFocused();
  await expect(page.getByTestId('robot-result')).toHaveText('Closed with Head selected');
  await expect(page.getByTestId('robot-canvas')).toHaveCount(0);
  expect(await page.evaluate(() => 'vortex3d' in window)).toBe(false);
  await page.getByRole('button', { name: 'Open 3D robot' }).click();
  await expect(page.getByTestId('robot-status')).toHaveText('No part selected');
  await expect(page.getByTestId('robot-canvas')).toHaveCount(1);
});

test('without WebGL the modal explains the problem and still closes', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof original>) {
      return String(args[0]).startsWith('webgl') ? null : Reflect.apply(original, this, args);
    } as typeof original;
  });
  await page.goto('/lab/three-model');
  await page.getByRole('button', { name: 'Open 3D robot' }).click();
  await expect(page.getByText('3D is not available in this browser.')).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByTestId('robot-dialog')).toBeHidden();
});
