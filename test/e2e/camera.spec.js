import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { writeBarcodeVideo } from '../barcode-images.mjs';
import { checkDigit } from '../../inventory.js';

const CODE = `200000000099${checkDigit('200000000099')}`;
mkdirSync('test-results', { recursive: true });
const video = 'test-results/barcode.y4m';
writeBarcodeVideo(video, CODE);

test.use({
  permissions: ['camera'],
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`] },
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.streams = [];
    navigator.mediaDevices.getUserMedia = async (c) => {
      const stream = await real(c);
      window.streams.push(stream);
      return stream;
    };
  });
  await page.goto('./');
});
const states = (page) => page.evaluate(() => window.streams.flatMap((s) => s.getTracks().map((t) => t.readyState)));

test('camera reads a real barcode, then stops', async ({ page }) => {
  await page.getByRole('button', { name: 'Scan barcode' }).click();
  await expect(page.getByLabel('Barcode number')).toHaveValue(CODE);
  await expect(page.locator('#camera')).toBeHidden();
  expect(await states(page)).toEqual(['ended']);
});

test('cancel stops the camera', async ({ page }) => {
  // Make decoding never succeed so the camera stays on until cancelled.
  await page.evaluate(() => { window.ZXingWASM.readBarcodes = async () => []; });
  await page.getByRole('button', { name: 'Scan barcode' }).click();
  await expect.poll(() => states(page)).toEqual(['live']);
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(await states(page)).toEqual(['ended']);
  await expect(page.getByRole('button', { name: 'Scan barcode' })).toBeFocused();
});
