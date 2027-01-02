import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, open, replace, test } from './test';

// Takes the pictures of the README. CI does it for every change and keeps them as "readme-pictures": download them into
// docs/images to renew the ones in the repository. With Chrome: npm run build && npx playwright test --project=pictures

const take = async (page: Page, name: string) => {
  await page.addStyleTag({ content: '.monaco-editor .scrollbar { visibility: hidden !important }' });
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `../docs/images/${name}.png`, animations: 'disabled' });
};
/** Makes the window as high as the page is long. */
const whole = async (page: Page) => {
  const height = await page.locator('#content').evaluate((el) => window.innerHeight + el.scrollHeight - el.clientHeight);
  await page.setViewportSize({ width: 1440, height });
};

for (const theme of ['light', 'dark']) {
  test(`Code, ${theme}`, async ({ page }) => {
    await open(page, `/?example=factorial&step=25&input=3&theme=${theme}`);
    await expect(page.locator('.monaco-editor .pc-line')).toBeVisible();
    await take(page, `workbench-${theme}`);
  });
}

test('Datapath', async ({ page }) => {
  await open(page, '/datapath?example=load-use&step=13&theme=light');
  await whole(page);
  await take(page, 'datapath');
});

test('Convert', async ({ page }) => {
  await open(page, '/convert?example=factorial&theme=light');
  await whole(page);
  await take(page, 'convert');
});

test('a challenge with a test that fails', async ({ page }) => {
  await open(page, '/?challenge=sum-array&theme=light');
  const section = page.getByRole('region', { name: 'Challenge: ' });
  await replace(page, readFileSync('../challenges/mips32/sum-array/wrong-empty.s', 'utf8').replace(/\r/g, '').replace(/^# fails.*\n/, ''));
  await section.getByRole('button', { name: 'Check' }).click();
  const through = section.getByRole('button', { name: 'Step through this test' });
  await through.click();
  await expect(page.locator('header [role=status]')).toHaveText(/^Loaded/);
  await expect(through).toBeEnabled();
  for (const step of [1, 2]) {
    await page.keyboard.press('F10');
    await expect(page.locator('header [role=status]')).toHaveText(new RegExp(` · step ${step}$`));
  }
  await through.scrollIntoViewIfNeeded();
  await take(page, 'practice');
});
