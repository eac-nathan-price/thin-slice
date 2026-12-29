import { expect, test, type Page } from '@playwright/test';
const errors = new WeakMap<Page, string[]>();
const shot = async (page: Page, name: string) => { if (process.env['SHOTS']) await page.screenshot({ path: `${process.env['SHOTS']}/${name}.png` }); };
test.beforeEach(async ({ page }) => {
  const seen: string[] = [];
  errors.set(page, seen);
  page.on('pageerror', (error) => seen.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') seen.push(message.text()); });
  await page.goto(process.env['STUDIO_URL']!);
  await page.getByLabel('Model').selectOption('Bambu Lab X1 Carbon');
});
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]); });
const grams = async (page: Page) => Number(/([\d.]+) g/.exec(await page.locator('footer output').innerText())![1]);

test('slices a cube, then the same cube with a dense modifier inside, and previews it', async ({ page }) => {
  await page.getByRole('button', { name: 'Add shape' }).click(); await page.getByRole('menuitem', { name: 'Cube', exact: true }).click();
  await page.getByRole('button', { name: 'Slice plate 1' }).click();
  await expect(page.getByRole('tab', { name: 'Preview' })).toHaveAttribute('aria-selected', 'true', { timeout: 40_000 });
  const plain = await grams(page);
  await expect(page.locator('.layers output')).toContainText('Layer 100');
  await shot(page, 'preview');
  await page.getByLabel('Top layer').fill('40');
  await expect(page.locator('.layers output')).toContainText('Layer 41');
  await page.locator('.studio canvas').focus(); await page.keyboard.press('f');
  await shot(page, 'preview-layer');
  await page.getByRole('tab', { name: 'Prepare' }).click();
  await page.getByRole('button', { name: 'Add volume' }).click(); await page.getByRole('menuitem', { name: 'Modifier', exact: true }).click();
  await page.getByLabel('Scale % X').fill('70');
  await page.getByLabel('Scale % X').blur();
  await page.getByRole('tab', { name: 'Strength' }).click();
  await page.getByLabel(/^Sparse infill density/).fill('100');
  await page.getByLabel(/^Sparse infill density/).blur();
  await shot(page, 'modifier');
  await expect(page.getByRole('tab', { name: 'Preview' })).toBeDisabled();
  await page.getByRole('button', { name: 'Slice plate 1' }).click();
  await expect(page.getByRole('tab', { name: 'Preview' })).toHaveAttribute('aria-selected', 'true', { timeout: 40_000 });
  expect(await grams(page)).toBeGreaterThan(plain + 1);
});
test('moves by dragging, undoes it, fills plates by arranging, and reopens a saved project', async ({ page }) => {
  await page.getByRole('button', { name: 'Add shape' }).click(); await page.getByRole('menuitem', { name: 'Cylinder', exact: true }).click();
  const x = page.getByLabel('Position X');
  await expect(x).toHaveValue('128');
  const from = await page.evaluate(() => { const r = document.querySelector('.studio canvas')!.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  // The red handle starts at the selected part and points along X.
  let moved = false;
  for (const dy of [0, 6, 12, -6, 18]) {
    await page.mouse.move(from.x + 45, from.y + dy); await page.mouse.down(); await page.mouse.move(from.x + 90, from.y + dy, { steps: 5 }); await page.mouse.up();
    if ((await x.count()) && (await x.inputValue()) !== '128') { moved = true; break; }
    await page.getByRole('button', { name: 'Cylinder' }).first().click();
  }
  expect(moved).toBe(true);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(x).toHaveValue('128');
  await page.getByLabel('Scale % X').fill('800'); await page.getByLabel('Scale % X').blur();
  await page.getByLabel('Scale % Y').fill('800'); await page.getByLabel('Scale % Y').blur();
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await page.getByRole('button', { name: 'Arrange' }).click();
  await expect(page.getByRole('button', { name: 'Plate 2' })).toBeVisible();
  await shot(page, 'plates');
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save' }).click();
  const file = await (await saved).path();
  await page.reload();
  await page.getByLabel('Open files').setInputFiles({ name: 'again.3mf', mimeType: 'model/3mf', buffer: (await import('node:fs')).readFileSync(file) });
  await expect(page.getByRole('button', { name: 'Cylinder × 2' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Plate 2' })).toBeVisible();
});
test('opens a zip and loose files of other types in one pick, and slices every plate', async ({ page }) => {
  const box = (w: number, h: number) => [`v 0 0 0`, `v ${w} 0 0`, `v ${w} ${w} 0`, `v 0 ${w} 0`, `v 0 0 ${h}`, `v ${w} 0 ${h}`, `v ${w} ${w} ${h}`, `v 0 ${w} ${h}`, 'f 1 4 3 2', 'f 5 6 7 8', 'f 1 2 6 5', 'f 2 3 7 6', 'f 3 4 8 7', 'f 4 1 5 8'].join('\n');
  const { strToU8, zipSync } = await import('fflate');
  await page.getByLabel('Open files').setInputFiles([
    { name: 'parts.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'a/slab.obj': strToU8(box(180, 1)), 'readme.txt': strToU8('hi') })) },
    { name: 'other.obj', mimeType: 'text/plain', buffer: Buffer.from(box(180, 1)) },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') },
  ]);
  await expect(page.getByRole('button', { name: 'Plate 2' })).toBeVisible();
  await expect(page.locator('.notice')).toContainText('Left out a file that is not STL, OBJ or 3MF.');
  await page.getByRole('button', { name: 'Slice all' }).click();
  await expect(page.getByRole('tab', { name: 'Preview' })).toHaveAttribute('aria-selected', 'true', { timeout: 60_000 });
});
