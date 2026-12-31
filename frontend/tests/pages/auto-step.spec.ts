import { draft, expect, open, test } from './test';

const LOOP = `main:   li   $t0, 0
again:  addi $t0, $t0, 1
        b    again
`;

test('the program steps by itself at the chosen speed until it is paused', async ({ page }) => {
  await draft(page, LOOP);
  await open(page, '/');
  const status = page.locator('header [role=status]'), auto = page.getByRole('button', { name: 'Auto step' });
  const speed = page.getByRole('combobox', { name: 'Automatic steps per second' });
  await expect(speed).toHaveValue('1');
  await speed.selectOption('20');
  await auto.click();
  await expect(auto).toHaveAttribute('aria-pressed', 'true');
  await expect(status).toHaveText(/^Stepping….* · step \d\d$/);
  await expect(page.getByRole('button', { name: /^Step$/ })).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('F5');
  await expect(status).toHaveText(/^Paused at line \d · step \d+$/);
  await expect(auto).toHaveAttribute('aria-pressed', 'false');
  const there = await status.textContent();
  await page.waitForTimeout(300);
  await expect(status).toHaveText(there!);
  await page.keyboard.press('F10');
  await expect(status).not.toHaveText(there!);
  await page.reload();
  await expect(speed).toHaveValue('20');
});

test('it goes on along the pages, waits for input, stops at a breakpoint and at the end', async ({ page }) => {
  await open(page, '/datapath?example=factorial-loop'); // with a breakpoint in its loop
  await page.getByRole('combobox', { name: 'Automatic steps per second' }).selectOption('20');
  await page.getByRole('button', { name: 'Auto step' }).click();
  const status = page.locator('header [role=status]');
  await page.getByRole('link', { name: 'Code' }).first().click();
  const input = page.getByRole('textbox', { name: /^The program is waiting for/ });
  await expect(input).toBeFocused();
  await expect(status).toHaveText('Waiting for an integer in the console');
  await input.fill('3');
  await input.press('Enter');
  const auto = page.getByRole('button', { name: 'Auto step' });
  for (let factor = 3; factor > 0; factor--) {
    await expect(status).toHaveText(/^Paused at line 15 · step \d+$/);
    await expect(auto).toHaveAttribute('aria-pressed', 'false');
    await auto.click();
  }
  await expect(status).toHaveText(/^Finished/);
  await expect(auto).toHaveAttribute('aria-pressed', 'false');
});

test('the run controls stay in one row on a phone', async ({ page }) => {
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page, '/?example=factorial-loop&step=2');
    const row = (await page.getByRole('toolbar', { name: 'Run controls' }).boundingBox())!;
    expect(row.height, `at ${width}`).toBeLessThan(45);
    expect(row.x + row.width, `at ${width}`).toBeLessThanOrEqual(width);
  }
});
