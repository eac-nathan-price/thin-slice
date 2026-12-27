import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('selects other manufacturers, saves a custom printer and exports only a fresh plate', async ({ page }) => {
  await page.goto(process.env['STUDIO_URL']!);
  const model = page.getByLabel('Model', { exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  for (const name of ['Prusa MK3S', 'Snapmaker A250', 'Ultimaker 2+']) {
    await model.selectOption(name);
    await expect(button('Export G-code')).toBeDisabled();
    await expect(button('Print plate')).toHaveCount(0);
  }
  await model.selectOption('MakerBot Sketch');
  await expect(page.getByText('Preview only', { exact: true })).toBeVisible();
  await expect(button('Export G-code')).toHaveCount(0);
  await button('+ Custom printer').click();
  const form = page.getByRole('dialog', { name: 'Custom printer' });
  await form.getByLabel('Printer name').fill('Workshop');
  await form.getByLabel('Width (mm)').fill('175');
  await form.getByLabel('Nozzle (mm)').fill('0.6');
  await form.getByLabel('Heated bed').uncheck();
  if (process.env['SHOTS']) await page.screenshot({ path: process.env['SHOTS'] + '/printer.png' });
  await button('Add printer').click();
  await expect(model).toHaveValue('Custom Workshop');
  await expect(page.getByText(/175 × 220 × 250/)).toBeVisible();
  await page.reload();
  await model.selectOption('Custom Workshop');
  await expect(page.getByText(/Unheated bed/)).toBeVisible();
  await button('Add shape').click();
  await page.getByRole('menuitem', { name: 'Cube', exact: true }).click();
  await button('Slice plate 1').click();
  await expect(button('Export G-code')).toBeEnabled({ timeout: 60_000 });
  const pending = page.waitForEvent('download');
  await button('Export G-code').click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/plate-1\.gcode$/);
  const code = readFileSync(await download.path(), 'utf8');
  expect(code).toContain('nozzle_diameter = 0.6');
  expect(code).not.toMatch(/^M(140|190)\b/m);
  await model.selectOption('Prusa MK3S');
  await expect(button('Export G-code')).toBeDisabled();
  await model.selectOption('Bambu Lab X1 Carbon');
  await expect(button('Print plate')).toBeDisabled();
});
