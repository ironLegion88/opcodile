import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, open, PAGES, replace, test } from './test';

// Each system draws text a little differently, and the reference pictures come from CI's
test.skip(process.platform !== 'linux', 'the reference pictures were taken on Linux');

/** Puts the editor at its first line, as how far it scrolled depends on when its font came, and hides its scroll bars, which fade out in their own time. */
async function steady(page: Page) {
  await page.addStyleTag({ content: '.monaco-editor .scrollbar { visibility: hidden !important }' });
  // Not hover(), which may scroll the page, or the editor sideways, to reach its target
  const editor = (await page.locator('[aria-label=Editor]').boundingBox())!;
  await page.mouse.move(editor.x + editor.width / 2, editor.y + editor.height / 2);
  await expect(async () => {
    await page.mouse.wheel(0, -5000);
    await expect(page.locator('.monaco-editor .lines-content')).toHaveCSS('top', '0px', { timeout: 500 });
  }).toPass();
  await page.mouse.move(0, 0);
}

const SCREENS = [{ screen: 'desktop', width: 1440, theme: 'light' }, { screen: 'phone', width: 390, theme: 'dark' }];

for (const [path, name] of Object.entries(PAGES)) {
  for (const { screen, width, theme } of SCREENS) {
    test(`${name} looks as before on a ${screen}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, `${path}?example=factorial&step=22&input=3&theme=${theme}`);
      if (path === '/') await expect(page.locator('.monaco-editor .pc-line, .monaco-editor .pc-text').first()).toBeVisible();
      // On a phone the editor is as high as 60% of the screen, so it would grow with the picture
      await page.addStyleTag({ content: '[aria-label=Editor] { min-height: 540px !important }' });
      // The whole page, up to a point: Learn is long, and its tables say what the instruction table says
      const height = await page.locator('#content').evaluate((el) => window.innerHeight + el.scrollHeight - el.clientHeight);
      await page.setViewportSize({ width, height: path === '/learn' ? 900 : Math.min(height, 3200) });
      await page.evaluate(() => document.fonts.ready);
      if (path === '/') await steady(page);
      await expect(page).toHaveScreenshot(`${name.toLowerCase()}-${screen}.png`);
    });
  }
}

for (const { screen, width, theme } of SCREENS) {
  test(`a challenge looks as before on a ${screen}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, `/?challenge=no-stalls&theme=${theme}`);
    const section = page.getByRole('region', { name: 'Challenge: ' });
    await section.getByRole('button', { name: 'Check' }).click();
    await expect(section.getByText('Goal missed')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await steady(page);
    await page.locator('#content').evaluate((el) => { el.scrollTop = 0; });
    await expect(page).toHaveScreenshot(`challenge-${screen}.png`);
  });

  test(`the solutions of a challenge look as before on a ${screen}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1800 }); // all of the section is in view
    await open(page, `/?challenge=by-rows&theme=${theme}`);
    await replace(page, readFileSync('../challenges/mips32/by-rows/solution.s', 'utf8').replace(/\r/g, ''));
    const section = page.getByRole('region', { name: 'Challenge: ' });
    await section.getByRole('button', { name: 'Check' }).click();
    await section.getByRole('button', { name: /^One loop/ }).click();
    await expect(section.getByRole('region', { name: 'Program: One loop' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(0, 0);
    await expect(section).toHaveScreenshot(`solutions-${screen}.png`);
  });
}
