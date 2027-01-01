import { expect, open, test } from './test';

test('the Stack tab counts the bytes that were pushed', async ({ page }) => {
  await open(page, '/?example=factorial');
  await page.keyboard.press('F10');
  await page.getByRole('tab', { name: 'Stack' }).click();
  const summary = page.getByRole('tabpanel').getByText(/bytes in use/);
  await expect(summary).toContainText('$sp = 0x7FFFEFFC · 0 bytes in use');
  await open(page, '/?example=factorial&step=26&input=3');
  await page.getByRole('tab', { name: 'Stack' }).click();
  await expect(summary).toContainText('$sp = 0x7FFFEFE4 · 24 bytes in use');
});

test('the hot spots of Profile agree with where the cycles went', async ({ page }) => {
  await open(page, '/profile?example=factorial&step=22&input=3');
  const table = (caption: RegExp) => page.locator('section, div').filter({ has: page.getByText(caption) }).last().getByRole('table');
  const cells = async (caption: RegExp, column: number) => (await table(caption).locator(`tbody tr td:nth-child(${column})`).allInnerTexts()).map(Number);
  const [, stalls, flushes] = await cells(/^Table 1\./, 2);
  const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
  expect(sum(await cells(/^Table 6\./, 5))).toBe(stalls + flushes); // all lines that ran are in the table
  await page.setViewportSize({ width: 390, height: 844 });
  const lost = page.getByRole('columnheader', { name: 'Lost' });
  await lost.evaluate((el) => document.querySelector('#content')!.scrollTo({ top: el.getBoundingClientRect().top }));
  await expect(lost).toBeInViewport({ ratio: 1 }); // without scrolling sideways
});

test('the Stack tab shows the newest frames of a deep recursion', async ({ page }) => {
  // 40 calls, and the breakpoint is where the last one begins to return
  await page.addInitScript((source) => localStorage.setItem('mips-studio.source.v1', JSON.stringify({ fileName: 'deep.s', source, exampleId: null, breakpoints: [14] })), [
    '.text', 'main:', 'li $a0, 39', 'jal down', 'li $v0, 10', 'syscall', 'down:', 'addi $sp, $sp, -8', 'sw $ra, 4($sp)', 'beq $a0, $zero, back', 'addi $a0, $a0, -1', 'jal down', 'back:', 'lw $ra, 4($sp)', 'addi $sp, $sp, 8', 'jr $ra',
  ].join('\n'));
  await open(page, '/');
  await page.keyboard.press('F5');
  await expect(page.locator('header [role=status]')).toHaveText(/^Paused at line 14/);
  await page.getByRole('tab', { name: 'Stack' }).click();
  const panel = page.getByRole('tabpanel', { name: 'Stack' });
  await expect(panel.getByText('320 bytes in use')).toBeVisible();
  await expect(panel.getByRole('cell', { name: '$sp', exact: true })).toBeVisible();
  await expect(panel.getByText('37 words between these are not shown.')).toBeVisible();
});
