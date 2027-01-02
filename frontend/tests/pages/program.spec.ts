import { expect, kept, open, programs, test, write } from './test';

const MINE = '.text\nmain:\n  addiu $t0, $zero, 42\n';

test('an example leaves the program alone, which is as it was when it comes back', async ({ page }) => {
  await open(page, '/');
  await write(page, 'mine.s', MINE);
  await open(page, '/');
  const list = programs(page), text = page.locator('.monaco-editor .view-lines'), status = page.locator('header [role=status]');
  await expect(list.locator('option:checked')).toHaveText('mine.s');
  await text.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('# end');
  await page.keyboard.press('F10');
  await expect(status).toHaveText(/^Paused at .* step 1$|^Finished/);
  const before = (await status.textContent())!;
  await list.selectOption('bubble');
  await expect(text).toContainText('# bubble_sort.s');
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await list.selectOption({ label: 'mine.s' });
  await expect(text).toContainText('# end');
  await expect(status).toHaveText(before);
  await page.locator('.monaco-editor textarea').first().focus();
  await page.keyboard.press('Control+z');
  await expect(text).not.toContainText('# end');
  await expect(text).toContainText('42');

  await list.selectOption('bubble');
  await page.reload();
  await expect(list.locator('option:checked')).toHaveText('bubble_sort.s');
  await expect(list.locator('optgroup[label="Open programs"] option')).toHaveText(['factorial.s', 'mine.s', 'bubble_sort.s']);
});

test('the list of programs opens at a key and changes nothing by itself', async ({ page, browserName }) => {
  await open(page, '/');
  const list = programs(page), name = await list.locator('option:checked').textContent();
  // Safari on a Mac opens every list at a key by itself
  test.skip(browserName === 'webkit' && !(await list.evaluate((el) => 'showPicker' in el)), 'WebKit cannot open a list for a page');
  for (const key of ['ArrowDown', 'b']) {
    await list.focus();
    await page.keyboard.press(key);
    await expect.poll(() => list.evaluate((el) => el.matches(':open'))).toBe(true);
    await expect(list.locator('option:checked')).toHaveText(name!);
    if (browserName === 'firefox') { await open(page, '/'); continue; } // its open list is the system's, out of a test's reach
    await page.keyboard.press('Escape');
    await expect.poll(() => list.evaluate((el) => el.matches(':open'))).toBe(false);
  }
  await expect(list.locator('optgroup[label="Open programs"] option')).toHaveCount(1);
});

test('the program menu works from the keyboard: download, close, delete and take it back', async ({ page }) => {
  await open(page, '/');
  await write(page, 'mine.s', MINE);
  await open(page, '/');
  const button = page.getByRole('button', { name: 'Program menu' }), item = (name: string | RegExp) => page.getByRole('menuitem', { name }), chosen = programs(page).locator('option:checked');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(item('Rename mine.s')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(item('Download mine.s')).toBeFocused();
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(file.suggestedFilename()).toBe('mine.s');
  await expect(button).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(item('Rename mine.s')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(item(/^Delete programs and reset/)).toBeFocused();
  await page.keyboard.press('Home');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await expect(item('Delete mine.s')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(button).toBeFocused();

  await button.click();
  await item('Delete mine.s').click();
  await expect(chosen).not.toHaveText('mine.s');
  await expect(programs(page).getByText('mine.s')).toHaveCount(0);
  await page.getByRole('main').getByRole('alert').filter({ hasText: 'mine.s was deleted.' }).getByRole('button', { name: 'Undo' }).press('Enter');
  await expect(chosen).toHaveText('mine.s');
  await expect(page.locator('.view-lines')).toContainText('42');
  await expect(page.locator('#content')).toBeFocused();

  await button.click();
  await item('Close mine.s').click();
  await expect(programs(page).locator('optgroup[label="My programs"] option')).toHaveText(['mine.s']);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('mine.s is closed, not deleted');
  await button.click();
  await expect(item(/^Delete factorial/)).toHaveAttribute('aria-disabled', 'true'); // an example
});

test('all work can be deleted from a shared computer, after a question', async ({ page }) => {
  await open(page, '/');
  await write(page, 'mine.s', MINE);
  await open(page, '/');
  const button = page.getByRole('button', { name: 'Program menu' }), dialog = page.getByRole('dialog', { name: 'Delete all programs and reset all challenges?' });
  const ask = async () => { await button.click(); await page.getByRole('menuitem', { name: /^Delete programs and reset/ }).click(); };
  await ask();
  await expect(dialog.getByRole('button', { name: 'Keep everything' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
  expect((await kept(page))?.source).toBe(MINE);
  await ask();
  await dialog.getByRole('button', { name: 'Delete and reset' }).click();
  await expect(programs(page).locator('option:checked')).toHaveText('untitled.s');
  expect(await page.evaluate(() => Object.values(localStorage).join())).not.toContain('addiu $t0, $zero, 42');
  await page.reload();
  await expect(programs(page).getByText('mine.s')).toHaveCount(0);
});

test('the page says that a program is not saved when the browser has no room', async ({ page }) => {
  await open(page, '/');
  await write(page, 'mine.s', MINE);
  await open(page, '/');
  await page.evaluate(() => {
    for (let size = 1 << 20; size; size >>= 1) for (let i = 0; ; i++) {
      try { localStorage.setItem(`filler-${size}-${i}`, 'x'.repeat(size)); } catch { break; }
    }
  });
  await page.locator('.monaco-editor .view-lines').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('# a line for which there is no room');
  const notice = page.getByRole('main').getByRole('alert').filter({ hasText: 'This browser has no room left, so mine.s is not saved.' });
  await expect(notice).toBeVisible();
  await expect(programs(page).locator('option:checked')).toHaveText('mine.s · not saved');
  await expect(page.getByRole('tab', { name: 'mine.s · not saved' })).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent('download'), notice.getByRole('button', { name: 'Download' }).click()]);
  expect(file.suggestedFilename()).toBe('mine.s');
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('filler')) localStorage.removeItem(key); });
  await page.keyboard.press('Escape');
  await page.locator('.monaco-editor textarea').first().focus();
  await page.keyboard.type('.');
  await expect(notice).toHaveCount(0);
  expect((await kept(page))?.source).toContain('no room.');
});

test('the console says how much of a long output it no longer keeps', async ({ page }) => {
  await open(page, '/');
  const source = '.data\nrow: .asciiz "0123456789abcdefghijklmnopqrstuvwxyz\\n"\n.text\nmain: li $s0, 3000\nloop: la $a0, row\n li $v0, 4\n syscall\n addi $s0, $s0, -1\n bnez $s0, loop\n';
  await write(page, 'long.s', source);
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
  await write(page, 'mine.s', MINE);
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
  const source = async () => (await kept(page))?.source;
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
  await programs(page).selectOption('bubble');
  await expect(page.locator('header [role=status]')).toHaveText(/^Loaded/);
  await page.getByRole('navigation').getByRole('link', { name: 'Code', exact: true }).click();
  await expect(text).toContainText('# bubble_sort.s');
  await page.locator('.monaco-editor textarea').first().focus();
  await page.keyboard.press('Control+z'); // there is nothing to undo in it
  await expect(text).toContainText('# bubble_sort.s');
  await page.keyboard.type('#'); // at the start
  await expect.poll(async () => (await kept(page))?.source).toMatch(/^## bubble_sort\.s/);
});

test('the line that is being typed stays in view when the errors show up', async ({ page }) => {
  await open(page, '/?example=factorial');
  await page.locator('.monaco-editor .view-lines').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('    sysc');
  const errors = page.getByRole('region', { name: 'Assembly errors' }), words = page.locator('.suggest-widget.visible');
  await expect(errors).toBeVisible();
  await expect(words).toBeVisible(); // it goes out of sight together with the line
  await expect.poll(async () => {
    const line = (await page.locator('.monaco-editor .cursor').first().boundingBox())!, list = (await errors.boundingBox())!;
    return line.y + line.height <= list.y + 1;
  }).toBe(true);
});

test('Enter ends the line while the editor offers words', async ({ page }) => {
  await open(page, '/?example=factorial');
  await page.locator('.monaco-editor .view-lines').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('    sysc'); // not the whole word: the editor does not offer the one that is there when it asks
  await expect(page.locator('.suggest-widget.visible')).toBeVisible();
  await page.keyboard.type('all');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await kept(page))?.source).toMatch(/\n {4}syscall\n *$/);
});

test('the run of another program stays, and every page says whose it is', async ({ page }) => {
  const says = 'The machine still holds factorial.s, paused at step 22.', line = page.getByText(says);
  const goTo = (name: string) => page.getByRole('navigation', { name: 'Modes' }).getByRole('link', { name, exact: true }).click();
  await open(page, '/?example=factorial&step=22&input=3');
  await page.getByRole('tab', { name: 'Data', exact: true }).click();
  await expect(line).toHaveCount(0);
  await programs(page).selectOption('bubble');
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
  await write(page, 'endless.s', '.text\nmain: j main\n');
  await open(page, '/');
  const status = page.locator('header [role=status]');
  await page.keyboard.press('F5');
  await expect(status).toHaveText(/^Running/);
  await programs(page).selectOption('bubble');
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
  await programs(page).selectOption('bubble');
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

test('a link that was left does not come back with the Back button', async ({ page }) => {
  await open(page, '/');
  await write(page, 'mine.s', MINE);
  await open(page, '/?example=factorial&step=6');
  const chosen = programs(page).locator('option:checked');
  await expect(chosen).toHaveText('factorial.s');
  await page.getByRole('navigation', { name: 'Modes' }).getByRole('link', { name: 'Memory', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Address space' })).toBeVisible();
  await programs(page).selectOption({ label: 'mine.s' });
  await page.goBack();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('42');
  await expect.poll(() => new URL(page.url()).search).toBe('');
  await page.reload();
  await expect(chosen).toHaveText('mine.s');
});

test('a link to an example that does not exist says so, and leads to those that do', async ({ page }) => {
  await open(page, '/');
  await write(page, 'mine.s', MINE);
  for (const path of ['/', '/memory']) {
    await open(page, `${path}?example=no-such-example`);
    const notice = page.getByRole('main').getByRole('alert').filter({ hasText: 'There is no example called “no-such-example”. All examples are on Learn.' });
    await expect(notice).toBeVisible();
    await expect(programs(page).locator('option:checked')).toHaveText('mine.s');
    await expect.poll(() => new URL(page.url()).search).toBe('');
    await notice.getByRole('link', { name: 'See the examples' }).click();
    await expect(page).toHaveURL(/\/learn#examples$/);
    await expect(page.getByRole('heading', { name: 'Examples', exact: true })).toBeInViewport();
    await expect(notice).toHaveCount(0);
  }
  await page.goBack();
  await expect(page.getByRole('navigation', { name: 'Address space' })).toBeVisible();
  await expect.poll(() => new URL(page.url()).search).toBe('');
});

test('two browser tabs show the same text of one program, and Undo takes back what came from the other', async ({ page }) => {
  await open(page, '/');
  await write(page, 'mine.s', MINE);
  await open(page, '/');
  const other = await page.context().newPage();
  try {
    await open(other, page.url());
    const text = page.locator('.monaco-editor .view-lines'), theirs = other.locator('.monaco-editor .view-lines');
    await expect(programs(other).locator('option:checked')).toHaveText('mine.s');
    await expect(theirs).toContainText('42');
    await theirs.click();
    await other.keyboard.press('Control+End');
    await other.keyboard.type('# from the other');
    await expect(text).toContainText('# from the other');
    await page.locator('.monaco-editor textarea').first().focus();
    await page.keyboard.press('Control+z');
    for (const shown of [text, theirs]) await expect(shown).not.toContainText('#'); // all of it, in one step
    await page.keyboard.press('Control+End');
    await page.keyboard.type('# from here');
    await expect(theirs).toContainText('# from here');
    for (const p of [page, other]) await expect(programs(p).getByText('mine-2.s')).toHaveCount(0);
  } finally { await other.close(); }
});
