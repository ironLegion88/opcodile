import { expect, open, test } from './test';

test('a program that an example has replaced comes back with Undo', async ({ page }) => {
  await open(page, '/');
  await page.evaluate(() => localStorage.setItem('mips-studio.source.v1', JSON.stringify({ fileName: 'mine.s', source: '.text\nmain:\n  addiu $t0, $zero, 42\n', exampleId: null, breakpoints: [] })));
  await open(page, '/');
  const menu = page.getByLabel('Open an example program'), notice = page.getByRole('main').getByRole('alert');
  await expect(notice).toHaveCount(0);
  await menu.selectOption('bubble');
  await expect(notice).toHaveText(/^Your program mine\.s was replaced\./);
  await expect(page.locator('header [role=status]')).toHaveText(/^Loaded/);
  await page.reload();
  await expect(menu).toHaveValue('bubble');
  await notice.getByRole('button', { name: 'Undo' }).press('Enter');
  await expect(notice).toHaveCount(0);
  await expect(menu.locator('option:checked')).toHaveText('mine.s');
  await expect(page.locator('.view-lines')).toContainText('42');
  await expect(page.locator('#content')).toBeFocused();
});

test('the console says how much of a long output it no longer keeps', async ({ page }) => {
  await open(page, '/');
  const source = '.data\nrow: .asciiz "0123456789abcdefghijklmnopqrstuvwxyz\\n"\n.text\nmain: li $s0, 3000\nloop: la $a0, row\n li $v0, 4\n syscall\n addi $s0, $s0, -1\n bnez $s0, loop\n';
  await page.evaluate((text) => localStorage.setItem('mips-studio.source.v1', JSON.stringify({ fileName: 'long.s', source: text, exampleId: null, breakpoints: [] })), source);
  await open(page, '/');
  await page.keyboard.press('F5');
  await expect(page.locator('header [role=status]')).toHaveText(/^Finished/, { timeout: 30_000 });
  await page.getByRole('tab', { name: /^Console/ }).click();
  const output = page.getByLabel('Program output');
  await expect(output).toHaveText(/^The first [0-9]+,[0-9]{3} characters are no longer kept\./);
  await expect(output).toContainText('0123456789abcdefghijklmnopqrstuvwxyz');
});

test('Convert starts with the program of the editor, also when it is opened first', async ({ page }) => {
  await open(page, '/');
  await page.evaluate(() => localStorage.setItem('mips-studio.source.v1', JSON.stringify({ fileName: 'mine.s', source: '.text\nmain:\n  addiu $t0, $zero, 42\n', exampleId: null, breakpoints: [] })));
  await open(page, '/convert');
  const text = page.getByRole('textbox', { name: 'Assembly source' });
  await expect(text).toHaveValue(/\$zero, 42/);
  await expect(page.getByRole('radio', { name: /^Read the bits of/ })).toHaveCount(1);
  await text.fill('nop');
  await page.getByRole('button', { name: 'Use mine.s' }).click();
  await expect(text).toHaveValue(/\$zero, 42/);
});

test('Convert gives the targets of branches in the listing a label', async ({ page }) => {
  await open(page, '/convert');
  await page.getByRole('radio', { name: 'Disassemble' }).check();
  await page.getByLabel('Hex words').fill('0x11000001\n0x08100000\n0x15000001\n0x0C140000');
  const listing = page.getByRole('region', { name: 'Disassembly' });
  await expect(listing.getByRole('radio', { name: /^Read the bits of/ })).toHaveCount(4);
  await expect(listing.getByRole('cell')).toContainText([
    '0x00400000', 'L_00400000: beq $t0, $zero, L_00400008', '0x11000001',
    '0x00400004', 'j L_00400000', '0x08100000',
    '0x00400008', 'L_00400008: bne $t0, $zero, L_00400010', '0x15000001', // the end of the listing
    '0x0040000C', 'jal 0x00500000', '0x0C140000',
  ]);
});

test('the editor is as it was left after a visit to another page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 600 });
  await open(page, '/?example=factorial');
  const text = page.locator('.monaco-editor .view-lines'), input = page.locator('.monaco-editor textarea').first();
  const source = () => page.evaluate(() => JSON.parse(localStorage.getItem('mips-studio.source.v1')!).source as string);
  const visit = async () => {
    await page.getByRole('navigation').getByRole('link', { name: 'Datapath', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Five-stage pipeline' })).toBeVisible();
    await expect(text).toHaveCount(0);
    await page.getByRole('navigation').getByRole('link', { name: 'Code', exact: true }).click();
    await expect(text).toBeVisible();
  };
  await text.click();
  await page.keyboard.press('Control+End');
  await expect(text).not.toContainText('# factorial.s');
  await visit();
  await expect(text).toContainText('jr');
  await expect(text).not.toContainText('# factorial.s'); // also with the next instruction further up
  await expect(page.locator('.monaco-editor .pc-line')).toHaveCount(0);
  await page.keyboard.press('F10');
  await expect(page.locator('.monaco-editor .pc-line')).toBeVisible(); // a step shows it
  await input.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('# one');
  await expect(text).toContainText('# one');
  await expect(text).not.toContainText('# factorial.s');
  await visit();
  await expect(text).toContainText('# one'); // scrolled to the same place
  await expect(text).not.toContainText('# factorial.s');
  await expect(page.locator('.monaco-editor .bp-glyph')).toHaveCount(1);
  await input.focus();
  await page.keyboard.type(' two'); // where the cursor was
  await expect.poll(source).toMatch(/# one two$/);
  await visit();
  await input.focus();
  await expect(async () => {
    await page.keyboard.press('Control+z');
    expect(await source()).not.toContain('# one');
  }).toPass();
  expect(await source()).toContain('# factorial.s');
});

test('a program that is opened on another page is in the editor afterwards, from its start', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 600 });
  await open(page, '/?example=factorial');
  const text = page.locator('.monaco-editor .view-lines');
  await text.click();
  await page.keyboard.press('Control+End');
  await expect(text).not.toContainText('# factorial.s');
  await page.getByRole('navigation').getByRole('link', { name: 'Memory', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Address space' })).toBeVisible();
  await page.getByLabel('Open an example program').selectOption('bubble');
  await expect(page.locator('header [role=status]')).toHaveText(/^Loaded/);
  await page.getByRole('navigation').getByRole('link', { name: 'Code', exact: true }).click();
  await expect(text).toContainText('# bubble_sort.s');
  await page.locator('.monaco-editor textarea').first().focus();
  await page.keyboard.press('Control+z'); // there is nothing to undo in it
  await expect(text).toContainText('# bubble_sort.s');
  await page.keyboard.type('#'); // at the start
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mips-studio.source.v1')!).source)).toMatch(/^## bubble_sort\.s/);
});

test('Enter ends the line while the editor offers words', async ({ page }) => {
  await open(page, '/?example=factorial');
  await page.locator('.monaco-editor .view-lines').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('    sysc'); // not the whole word: the editor does not offer the one that is there when it asks
  await expect(page.locator('.suggest-widget.visible')).toBeVisible();
  await page.keyboard.type('all');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mips-studio.source.v1')!).source)).toMatch(/\n {4}syscall\n *$/);
});

test('the run of another program stays, and every page says whose it is', async ({ page }) => {
  const says = 'The machine still holds factorial.s, paused at step 22.', line = page.getByText(says);
  const goTo = (name: string) => page.getByRole('navigation', { name: 'Modes' }).getByRole('link', { name, exact: true }).click();
  await open(page, '/?example=factorial&step=22&input=3');
  await page.getByRole('tab', { name: 'Data', exact: true }).click();
  await expect(line).toHaveCount(0);
  await page.getByLabel('Open an example program').selectOption('bubble');
  await expect(page.locator('header [role=status]')).toHaveText(/^Ready/);
  await expect(line).toBeVisible();
  await page.getByRole('tab', { name: 'Registers', exact: true }).click(); // those of the program in the editor, at its start
  await expect(line).toHaveCount(0);
  await page.getByRole('tab', { name: /^Console/ }).click();
  await expect(line).toBeVisible();
  for (const name of ['Datapath', 'Memory', 'Profile']) {
    await goTo(name);
    await expect(line, name).toBeVisible();
  }
  await expect(page.getByRole('main')).toContainText('22 instructions in');
  await goTo('Code');
  await page.keyboard.press('F10');
  await expect(page.locator('header [role=status]')).toHaveText(/^Paused at .* step 1$/);
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The machine now holds bubble_sort.s. factorial.s was paused at step 22.');
  await expect(line).toHaveCount(0);
});

test('a run ends when another program is opened, which runs when it is asked to', async ({ page }) => {
  await open(page, '/');
  await page.evaluate(() => localStorage.setItem('mips-studio.source.v1', JSON.stringify({ fileName: 'endless.s', source: '.text\nmain: j main\n', exampleId: null, breakpoints: [] })));
  await open(page, '/');
  const status = page.locator('header [role=status]');
  await page.keyboard.press('F5');
  await expect(status).toHaveText(/^Running/);
  await page.getByLabel('Open an example program').selectOption('bubble');
  await expect(status).toHaveText(/^Ready/);
  await page.getByRole('tab', { name: /^Console/ }).click();
  await expect(page.getByText(/^The machine still holds endless\.s, paused at step [0-9]+\.$/)).toBeVisible();
  await page.keyboard.press('F5');
  await expect(status).toHaveText(/^Paused at line/); // at the breakpoint that the example has
  await expect(page.getByText(/^The machine still holds/)).toHaveCount(0);
});

test('a program does not get the Undo of an earlier one when Code is left before its editor is there', async ({ page }) => {
  await open(page, '/?example=factorial');
  const text = page.locator('.monaco-editor .view-lines'), modes = page.getByRole('navigation', { name: 'Modes' });
  await text.click();
  await page.keyboard.type('# mine');
  await modes.getByRole('link', { name: 'Memory', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Address space' })).toBeVisible();
  await page.getByLabel('Open an example program').selectOption('bubble');
  // Both clicks in one go: the editor needs longer than that to appear
  await page.evaluate(async () => {
    const link = (name: string) => [...document.querySelectorAll<HTMLElement>('nav[aria-label=Modes] a')].find((a) => a.textContent === name && a.offsetParent)!;
    link('Code').click();
    while (location.pathname !== '/') await new Promise((done) => requestAnimationFrame(done));
    link('Memory').click();
  });
  await expect(page.getByRole('navigation', { name: 'Address space' })).toBeVisible();
  await modes.getByRole('link', { name: 'Code', exact: true }).click();
  await expect(text).toContainText('# bubble_sort.s');
  await page.locator('.monaco-editor textarea').first().focus();
  await page.keyboard.press('Control+z');
  await expect(text).toContainText('# bubble_sort.s');
});
