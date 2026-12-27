import { expect, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';

test('reviews a fresh slice and makes just one confirmed request, with a separate Connect option', async ({ page }) => {
  const calls: string[] = [], errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const printers = [
    { id: 'ABC123', name: 'Workshop', model: 'BL-P001', nozzle: 0.4, online: true, status: 'SUCCESS' },
    { id: 'ABC456', name: 'Office', model: 'BL-P001', nozzle: 0.4, online: true, status: 'RUNNING' },
  ];
  await page.route('**/thin-slice/cloud/*', async route => {
    const request = route.request(), action = request.url().split('/').pop()!;
    calls.push(action);
    if (action === 'print') {
      expect(request.headers()).toMatchObject({ 'x-session': 'example', 'x-printer': 'ABC123', 'x-slot': '-1', 'x-confirm': 'print' });
      const files = unzipSync(request.postDataBuffer()!);
      expect(strFromU8(files['Metadata/slice_info.config']!)).toContain('Thin Slice');
    }
    await route.fulfill({ json: action === 'login' ? { id: 'example', printers } : action === 'print' ? { task: '987' } : {} });
  });
  await page.goto(process.env['STUDIO_URL']!);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByLabel('Model').selectOption('Bambu Lab X1 Carbon');
  await expect(button('Print plate')).toBeDisabled();
  await button('Add shape').click();
  await page.getByRole('menuitem', { name: 'Cube', exact: true }).click();
  await button('Slice plate 1').click();
  await button('Print plate').click({ timeout: 40_000 });
  await expect(page.getByRole('dialog')).toContainText('Bambu Lab X1 Carbon');
  expect(calls).toEqual([]);
  await button('Bambu Connect').click();
  const pending = page.waitForEvent('download');
  await button('Save print file').click();
  const download = await pending;
  await expect(button('Open Bambu Connect')).toBeDisabled();
  const folder = page.getByLabel('Folder where you saved it');
  await folder.fill('https://example.org');
  await expect(button('Open Bambu Connect')).toBeDisabled();
  await folder.fill('/Users/test/Downloads');
  const link = await page.getByRole('link', { name: 'Open Bambu Connect' }).getAttribute('href');
  expect(new URL(link!).searchParams.get('path')).toBe('/Users/test/Downloads/' + download.suggestedFilename());
  await button('Bambu Cloud').click();
  await page.getByLabel('Bambu account email').fill('test@example.org');
  await button('Email me a code').click();
  await page.getByLabel('Email code').fill('123456');
  await button('Sign in').click();
  await expect(page.getByText(/Office · C456/)).toHaveJSProperty('disabled', true);
  await page.getByLabel('Cloud printer').selectOption('ABC123');
  await page.getByLabel('Filament source').selectOption('-1');
  await expect(button('Upload and start print')).toBeDisabled();
  await page.getByLabel(/I checked/).check();
  if (process.env['SHOTS']) await page.screenshot({ path: process.env['SHOTS'] + '/print.png' });
  await button('Upload and start print').click();
  await expect(page.getByRole('dialog')).toContainText('Cloud task 987');
  await expect(button('Upload and start print')).toHaveCount(0);
  expect(calls).toEqual(['code', 'login', 'print']);
  await button('Close').click();
  await page.getByRole('tab', { name: 'Prepare' }).click();
  await button('Add shape').click();
  await page.getByRole('menuitem', { name: 'Cube', exact: true }).click();
  await expect(button('Print plate')).toBeDisabled();
  expect(errors).toEqual([]);
});
