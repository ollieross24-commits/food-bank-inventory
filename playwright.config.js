import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'test/e2e',
  outputDir: 'test-results',
  use: { ...devices['Pixel 7'], baseURL: 'http://localhost:4173/food-bank-inventory/', trace: 'off' },
  webServer: { command: 'node test/serve.mjs', url: 'http://localhost:4173/', env: { PORT: '4173' }, reuseExistingServer: false },
});
