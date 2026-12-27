import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { barcodePng } from '../barcode-images.mjs';
import { checkDigit } from '../../inventory.js';

const CODE = `200000000099${checkDigit('200000000099')}`;
const errors = [];

test.beforeEach(async ({ page, context }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  context.on('request', (r) => {
    if (!/^(blob:|data:|http:\/\/localhost:4173\/)/.test(r.url())) errors.push(`outside request: ${r.url()}`);
  });
  await page.goto('./');
});
test.afterEach(() => expect(errors).toEqual([]));

const nav = (page, name) => page.getByRole('navigation').getByRole('button', { name }).click();
async function add(page, { name, quantity = '1', expiry, target, barcode }) {
  await nav(page, 'Add');
  await page.getByLabel('Item name').fill(name);
  if (barcode) await page.getByLabel('Barcode number').fill(barcode);
  await page.getByLabel('Quantity').fill(quantity);
  if (expiry) await page.getByLabel('Expiry date').fill(expiry);
  if (target) await page.getByLabel('How many do you want').fill(target);
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await expect(page.getByRole('status')).toContainText('Added');
}
const saveDownload = async (page, button) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
  return readFile(await download.path(), 'utf8');
};
const photo = (page, code) => page.getByLabel('Use a photo of the barcode').setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: barcodePng(code) });

test('add, reload, order, undo', async ({ page }) => {
  await add(page, { name: 'Later', expiry: '2099-01-01' });
  await add(page, { name: 'Never' });
  await add(page, { name: 'Old', expiry: '2020-01-01' });
  await page.reload();
  await nav(page, 'Stock');
  await expect(page.locator('#stock-list h3')).toHaveText(['Old', 'Later', 'Never']);
  await expect(page.locator('#stock-list li').first()).toContainText('Expired');
  await page.getByRole('button', { name: /^− 1.*Never/ }).click();
  await expect(page.locator('#stock-list h3')).toHaveText(['Old', 'Later']);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#stock-list h3')).toHaveText(['Old', 'Later', 'Never']);
  await page.getByText('All products and targets').click();
  await page.getByRole('button', { name: 'Delete product Old' }).click();
  await expect(page.locator('#stock-list h3')).toHaveText(['Later', 'Never']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('#stock-list h3')).toHaveText(['Old', 'Later', 'Never']);
});

test('errors are linked and focused', async ({ page }) => {
  await page.getByRole('button', { name: 'Add to stock' }).click();
  const name = page.getByLabel('Item name');
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription('Type a name for the item.');
});

test('most needed list, inline target and CSV', async ({ page }) => {
  await add(page, { name: '=SUM(A1)', quantity: '1', target: '10' });
  await add(page, { name: 'Beans, "big"', quantity: '8', target: '10' });
  await nav(page, 'Most needed');
  await expect(page.locator('#needed-list h3')).toHaveText(['=SUM(A1)', 'Beans, "big"']);
  const csv = await saveDownload(page, 'Download list (CSV)');
  expect(csv).toBe('\uFEFFItem,Have,Keep in stock,Need\r\n\'=SUM(A1),1,10,9\r\n"Beans, ""big""",8,10,2\r\n');
  await page.locator('#needed-list li').last().getByRole('textbox').fill('8');
  await page.getByRole('button', { name: 'Save target for Beans' }).click();
  await expect(page.locator('#needed-list h3')).toHaveText(['=SUM(A1)']);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('h1')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
  await expect(page.getByText('Food bank list,')).toBeVisible();
});

test('a half-typed target survives leaving and returning', async ({ page }) => {
  await add(page, { name: 'Rice', target: '10' });
  await nav(page, 'Most needed');
  const box = page.locator('#needed-list').getByRole('textbox');
  await box.fill('25');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(box).toHaveValue('25');
});

test('backup round trip, undo, and bad file rejected', async ({ page }) => {
  await page.getByRole('button', { name: 'Load sample data' }).click();
  await nav(page, 'Backup');
  const backup = await saveDownload(page, 'Save backup file');
  const stored = () => page.evaluate(() => localStorage.getItem('food-bank-inventory'));
  const original = await stored();
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await add(page, { name: 'Other' });
  const other = await stored();
  await nav(page, 'Backup');
  const restore = (text) => page.getByLabel('Restore from backup').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(text) });

  await restore(backup.replace(/"quantity": 14/, '"quantity": -1'));
  await expect(page.getByRole('status')).toContainText('Nothing was changed');
  await expect(page.getByRole('button', { name: 'Yes, replace it' })).toBeHidden();
  expect(await stored()).toBe(other);

  await restore(backup);
  await expect(page.locator('#confirm-text')).toContainText('1 products and 1 batches) with 8 products and 7 batches');
  expect(await stored()).toBe(other);
  await page.getByRole('button', { name: 'Yes, replace it' }).click();
  await expect(page.getByRole('status')).toContainText('Backup restored');
  expect(await stored()).toBe(original);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await stored()).toBe(other);
});

test('damaged data is kept, downloadable, and not overwritten', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('food-bank-inventory', '{broken'));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('could not be read');
  await page.getByLabel('Item name').fill('Rice');
  await page.getByLabel('Quantity').fill('1');
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await expect(page.getByRole('status')).toContainText('NOT SAVED');
  await nav(page, 'Backup');
  await page.getByRole('button', { name: 'Save backup file' }).click();
  await expect(page.getByRole('status')).toContainText('No backup made');
  expect(await saveDownload(page, 'Download the saved data')).toBe('{broken');
  expect(await page.evaluate(() => localStorage.getItem('food-bank-inventory'))).toBe('{broken');
});

test('a failed save says so', async ({ page }) => {
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
  await page.getByLabel('Item name').fill('Rice');
  await page.getByLabel('Quantity').fill('1');
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await expect(page.getByRole('status')).toContainText('NOT SAVED');
  await expect(page.getByLabel('Item name')).toHaveValue('Rice');
});

test('two tabs do not overwrite each other', async ({ page, context }) => {
  const second = await context.newPage();
  await second.goto('./');
  await add(page, { name: 'From first' });
  await add(second, { name: 'From second' });
  await nav(page, 'Stock');
  await expect(page.locator('#stock-list h3')).toHaveText(['From first', 'From second']);
});

test('photo of a barcode is decoded and matches the typed form', async ({ page }) => {
  await photo(page, CODE);
  await expect(page.getByLabel('Barcode number')).toHaveValue(CODE);
  await add(page, { name: 'Scanned soup', barcode: CODE });
  await photo(page, CODE);
  await expect(page.getByLabel('Item name')).toHaveValue('Scanned soup');
  await photo(page, '0036000291452');
  await expect(page.getByLabel('Barcode number')).toHaveValue('0036000291452');
});

test('camera blocked shows a friendly message', async ({ page }) => {
  // Stubbed: headless Chromium has no permission prompt to refuse.
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; });
  await page.getByRole('button', { name: 'Scan barcode' }).click();
  await expect(page.getByRole('status')).toContainText('The camera is blocked');
  await expect(page.locator('#camera')).toBeHidden();
});

test('works offline after the first load, including the decoder', async ({ page, context }) => {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r));
  });
  await context.setOffline(true);
  await page.reload();
  await photo(page, CODE);
  await expect(page.getByLabel('Barcode number')).toHaveValue(CODE);
  await add(page, { name: 'Offline item' });
});

test('keyboard only: add an item', async ({ page }) => {
  const tabTo = async (locator) => {
    for (let i = 0; i < 30; i++) {
      if (await locator.evaluate((n) => n === document.activeElement)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error('not reachable by Tab');
  };
  await tabTo(page.getByLabel('Item name'));
  await page.keyboard.type('Keys');
  await tabTo(page.getByLabel('Quantity'));
  await page.keyboard.type('3');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toContainText('Added 3 × Keys');
  await page.keyboard.press('Shift+Tab');
  await tabTo(page.getByRole('navigation').getByRole('button', { name: 'Stock' }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Stock, soonest' })).toBeFocused();
});

for (const fontSize of ['18px', '36px']) {
  test(`no sideways scrolling at 320px, ${fontSize} text`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole('button', { name: 'Load sample data' }).click();
    await add(page, { name: 'Averyveryveryveryverylongunbrokenitemnameindeed', target: '5' });
    await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, fontSize);
    for (const view of ['Add', 'Stock', 'Most needed', 'Backup']) {
      await nav(page, view);
      if (view === 'Stock') await page.getByText('All products and targets').click();
      const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(extra, view).toBeLessThanOrEqual(0);
    }
    const small = await page.evaluate(() => [...document.querySelectorAll('button, input, summary')]
      .filter((n) => n.offsetParent && n.getBoundingClientRect().height < 48).map((n) => n.outerHTML));
    expect(small).toEqual([]);
  });
}
