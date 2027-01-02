import { defineConfig } from '@playwright/test';

import type { Options } from './tests/pages/test';

const PORT = 3105, REFERENCES = ['look.spec.ts', 'texts.spec.ts'];

/**
 * Tests of the built site, served as it is in public. In Chrome: npm run build && npm run test:pages. In the others, which
 * npx playwright install firefox webkit fetches: npx playwright test --project=firefox --project=webkit
 */
export default defineConfig<object, Options>({
  testDir: 'tests/pages',
  fullyParallel: true,
  workers: 2,
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  snapshotPathTemplate: 'tests/pages/reference/{arg}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixels: 100 } }, // two runs of the same page differ in about ten; a changed word in hundreds
  use: { baseURL: `http://127.0.0.1:${PORT}`, viewport: { width: 1440, height: 900 }, contextOptions: { reducedMotion: 'reduce' } },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    { name: 'pictures', use: { channel: 'chrome' }, testMatch: 'readme-pictures.ts' },
    // Without the references: the pictures are of Chrome's drawing, and each browser breaks the text of a page into other lines
    { name: 'firefox', use: { browserName: 'firefox' }, testIgnore: REFERENCES },
    // The engine of Safari. It says that it runs on a Mac, where the editor has other shortcuts than the tests press
    { name: 'webkit', use: { browserName: 'webkit', agent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15' }, testIgnore: REFERENCES },
  ],
  webServer: { command: `npx wrangler dev --ip 127.0.0.1 --port ${PORT}`, url: `http://127.0.0.1:${PORT}`, timeout: 120_000, reuseExistingServer: false },
});
