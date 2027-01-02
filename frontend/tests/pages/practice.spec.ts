import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { challengeFile, chooseChallenge, expect, kept, open, programs, replace, test, write } from './test';

const MINE = '.text\nmain:\n  addiu $t0, $zero, 42\n';
/** Adds up an array, and one word even if there is none. */
const WRONG = '.text\nli $s0, 0\nloop:\nlw $t0, 0($a0)\naddu $s0, $s0, $t0\naddiu $a0, $a0, 4\naddiu $a1, $a1, -1\nbgtz $a1, loop\n';
const RIGHT = '.text\nli $s0, 0\nloop:\nblez $a1, done\nlw $t0, 0($a0)\naddu $s0, $s0, $t0\naddiu $a0, $a0, 4\naddiu $a1, $a1, -1\nb loop\ndone:\n';

const section = (page: Page) => page.getByRole('region', { name: 'Challenge: ' });
const status = (page: Page) => page.locator('header [role=status]');
const text = (page: Page) => page.locator('.monaco-editor .view-lines');
const goTo = (page: Page, name: string) => page.getByRole('navigation', { name: 'Modes' }).getByRole('link', { name, exact: true }).click();

/** Opens a challenge from the list, without loading the page anew. */
async function pick(page: Page, title: string) {
  if (new URL(page.url()).pathname !== '/learn') await goTo(page, 'Learn');
  await page.getByRole('main').getByRole('link', { name: 'Practice', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Practice' })).toBeVisible();
  await page.getByRole('link', { name: `Open ${title}` }).click();
  await expect(page.getByRole('region', { name: `Challenge: ${title}` })).toBeVisible();
  await expect(text(page)).toBeVisible();
}

test('a challenge is opened from the list, checked, stepped through and solved', async ({ page }) => {
  await open(page, '/practice');
  await expect(page.getByRole('navigation', { name: 'Modes' }).getByRole('link', { name: 'Learn', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('toolbar')).toHaveCount(0);
  const row = page.getByRole('list', { name: 'Challenges' }).getByRole('listitem').filter({ hasText: 'Sum an array' });
  await expect(row).not.toContainText(/Started|Solved/);
  await row.getByRole('link', { name: 'Open Sum an array' }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/' && url.search === '');
  await expect(programs(page).locator('option:checked')).toHaveText('sum-array.s');

  const check = section(page).getByRole('button', { name: 'Check' }), tests = section(page).getByRole('list', { name: 'Tests' }).getByRole('listitem');
  await expect(tests).toHaveText([/^Not run.*three numbers/, /^Not run.*five numbers/, /^Not run.*an empty array/]);
  await expect(section(page).getByText('Each test sets the values under “Given”, then runs your program from its start.')).toBeVisible();
  await expect(tests.first()).toContainText('numbers: 3, -4, 5');
  await expect(section(page).getByRole('button', { name: 'Show a hint' })).toHaveCount(0);

  await replace(page, WRONG);
  await check.focus();
  await page.keyboard.press('Enter');
  await expect(section(page).getByRole('status')).toHaveText('2 of 3 tests passed. “an empty array” failed.');
  await expect(check).toBeFocused();
  await expect(tests).toHaveText([/^Passed.*three numbers/, /^Passed.*five numbers/, /^Failed.*an empty array/]);
  await expect(tests.first()).not.toContainText('numbers: 3, -4, 5'); // only the first one that failed is open
  await expect(tests.last()).toContainText('$s0 is 99, expected 0.');
  await expect(tests.last()).toContainText('numbers: 99');

  await section(page).getByRole('button', { name: 'Show a hint' }).click();
  await expect(section(page).getByRole('list', { name: 'Hints' }).getByRole('listitem')).toHaveCount(1);
  await section(page).getByRole('button', { name: 'Next hint (2 of 3)' }).click();
  await expect(section(page).getByRole('list', { name: 'Hints' }).getByRole('listitem')).toHaveCount(2);
  await page.keyboard.press('Tab'); // the focus is at the hint, before the next button
  await page.keyboard.press('Enter');
  await expect(section(page).getByRole('list', { name: 'Hints' }).getByRole('listitem').last()).toBeFocused(); // with its button gone
  await tests.last().getByRole('button', { name: /^See line \d$/ }).click();
  await expect(page.locator('.monaco-editor .active-line-number')).toHaveText('5');

  // The machine is at that test, and Reset goes back to it
  const through = tests.last().getByRole('button', { name: 'Step through this test' });
  await through.click();
  await expect(status(page)).toHaveText(/^Loaded · stopped before line 2/);
  await expect(through).toBeEnabled(); // until then the page ignores Run and Step
  await page.keyboard.press('F10');
  await expect(status(page)).toHaveText(/ · step 1$/);
  await page.keyboard.press('F10');
  await expect(status(page)).toHaveText(/ · step 2$/);
  await expect(page.getByRole('row').filter({ hasText: '$t0' })).toContainText('0x00000063');
  await expect(page.getByRole('row').filter({ hasText: '$t1' })).toContainText('0xBAD00909');
  await expect(tests.last()).toContainText('0xBAD… marks a register that nobody has set.');

  const solutions = section(page).getByRole('list', { name: 'Solutions, and what they cost in the test “three numbers”' });
  await replace(page, RIGHT);
  await expect(section(page).getByText('You have changed the program since this check.')).toBeVisible();
  await expect(solutions).toHaveCount(0);
  await check.click();
  await expect(section(page).getByRole('status')).toHaveText('All 3 tests passed.');
  await expect(section(page)).toContainText('An array is words at addresses 4 bytes apart');
  await expect(section(page).getByText('Solved', { exact: true })).toBeVisible();
  await expect(solutions.getByRole('listitem')).toHaveText([/^Yours20 instructions$/, /\d+ instructions$/]);
  await expect(solutions.locator('pre')).toHaveCount(0);
  await solutions.getByRole('button').click();
  await expect(solutions.locator('pre')).toContainText('$a0');

  await section(page).getByRole('link', { name: 'All challenges' }).click();
  await expect(row).toContainText('Solved, 20 instructions');
  await page.reload();
  await expect(row).toContainText('Solved, 20 instructions');
  await row.getByRole('link', { name: 'Open Sum an array' }).click();
  await expect(text(page)).toContainText('blez');
  await section(page).getByRole('link', { name: 'How long is a text' }).click(); // the next one
  await expect(page.getByRole('region', { name: 'Challenge: How long is a text' })).toBeVisible();
  await expect(programs(page).locator('option:checked')).toHaveText('string-length.s');
});

test('a program that types in what the test sets is told so', async ({ page }) => {
  await open(page, '/?challenge=add-three');
  await expect(section(page)).toContainText('When your program starts, $t0, $t1 and $t2 already hold a number each.');
  await replace(page, '.text\nmain:\nli $t0, 5\nli $t1, 7\nli $t2, 30\naddu $t3, $t0, $t1\naddu $t3, $t3, $t2\n');
  await section(page).getByRole('button', { name: 'Check' }).click();
  await expect(section(page).getByRole('status')).toHaveText('1 of 2 tests passed. “with a negative number” failed.');
  await expect(section(page)).toContainText('$t3 is 42, expected -149. The test puts values in $t0, $t1 and $t2 before the program starts. Lines 3 to 5 replace them, and nothing has read them by then.');
  await section(page).getByRole('button', { name: 'Lines 3 to 5' }).click();
  await expect(page.locator('.monaco-editor .active-line-number')).toHaveText('3');
});

for (const [screen, width, height] of [['a laptop', 1440, 900], ['a phone', 390, 800], ['a low window', 1280, 450]] as const) {
  test(`the result of a check is in sight on ${screen}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, '/?challenge=sum-array');
    const says = section(page).getByRole('status'), check = section(page).getByRole('button', { name: 'Check' });
    await replace(page, RIGHT);
    await check.click();
    await expect(says).toHaveText('All 3 tests passed.');
    if (screen === 'a laptop') await expect(section(page).getByRole('listitem').filter({ hasText: /^Yours/ })).toBeInViewport({ ratio: 1 });
    await replace(page, WRONG); // it is marked as solved, and now it fails
    await check.click();
    await expect(says).toHaveText('2 of 3 tests passed. “an empty array” failed.');
    // Where the section scrolls by itself, the test and the way to a hint come into view; elsewhere the sentence says it
    if (screen === 'a laptop') {
      await expect(section(page).getByText('$s0 is 99, expected 0.')).toBeInViewport({ ratio: 1 });
      await expect(section(page).getByRole('button', { name: 'Show a hint' })).toBeInViewport({ ratio: 1 });
    } else {
      await expect(says).toBeInViewport({ ratio: 1 });
      expect((await says.boundingBox())!.height).toBeGreaterThan(15);
    }
  });
}

test('a result is saved as a file, which opens with its challenge', async ({ page }) => {
  await open(page, '/?challenge=sum-array');
  const save = section(page).getByRole('button', { name: 'Save result' });
  await expect(save).toHaveCount(0);
  await replace(page, WRONG);
  await section(page).getByRole('button', { name: 'Check' }).click();
  await expect(section(page).getByRole('status')).toContainText('2 of 3 tests passed.');
  const [file] = await Promise.all([page.waitForEvent('download'), save.click()]);
  expect(file.suggestedFilename()).toBe('sum-array.s');
  const saved = readFileSync(await file.path(), 'utf8');
  expect(saved).toMatch(/\n# --- Opcodile result 1\n# challenge: mips32\/sum-array, version 2\n# checked: 2 of 3 tests passed; \d+ instructions\n$/);
  await replace(page, RIGHT);
  await expect(save).toHaveCount(0); // the results are about another program now

  const choose = async (name: string, content: string) => {
    await page.getByRole('button', { name: 'Program menu' }).click();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: 'Open a file…' }).click()]);
    await chooser.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
  };
  await choose('from-home.s', saved);
  await expect(programs(page).locator('option:checked')).toHaveText('from-home.s');
  await expect(section(page)).toContainText('Sum an array');
  expect((await kept(page))?.source).toBe(WRONG);
  await expect(programs(page).locator('optgroup[label="Open programs"] option').filter({ hasText: 'sum-array.s' })).toHaveCount(1); // what was there
  await choose('plain.s', MINE);
  await expect(programs(page).locator('option:checked')).toHaveText('plain.s');
  await expect(section(page)).toHaveCount(0);
});

test('a challenge from a file is opened, solved, found again and removed', async ({ page }) => {
  await open(page, '/practice');
  const files = page.getByRole('list', { name: 'Challenges from files' }), alert = page.getByRole('main').getByRole('alert');
  await expect(files).toHaveCount(0);
  await chooseChallenge(page, challengeFile().replace('$a0" = 21', '$a9" = 21'));
  await expect(alert).toHaveText(/^week-3\.toml cannot be opened as a challenge: test 'a small number', registers: there is no general register '\$a9'\.$/);
  await expect(files).toHaveCount(0);

  await chooseChallenge(page, challengeFile());
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await expect(page.getByRole('region', { name: 'Challenge: Twice as much' })).toContainText('Week 3');
  await expect(text(page)).toContainText('Leave twice that number');
  await replace(page, '.text\naddu $s0, $a0, $a0\n');
  await section(page).getByRole('button', { name: 'Check' }).click();
  await expect(section(page).getByRole('status')).toHaveText('The test passed.');
  await expect(section(page).getByText('Solved', { exact: true })).toBeVisible();
  await expect(section(page)).toContainText('can use the same register twice');
  await expect(section(page)).not.toContainText('Solutions');
  const [file] = await Promise.all([page.waitForEvent('download'), section(page).getByRole('button', { name: 'Save result' }).click()]);
  expect(readFileSync(await file.path(), 'utf8')).toContain('\n# challenge: mips32/cs101-week-3-double, version 1\n# checked: 1 of 1 test passed; 1 instruction\n');

  // The browser keeps it, and also knows it by its address
  await open(page, '/practice');
  await expect(files.getByRole('listitem')).toHaveText([/^Twice as much.*Solved, 1 instruction$/]);
  await open(page, '/?challenge=cs101-week-3-double');
  await expect(text(page)).toContainText('addu');
  await open(page, '/practice');
  await files.getByRole('button', { name: 'Remove Twice as much' }).click();
  await expect(alert).toContainText('“Twice as much” is removed. Your program cs101-week-3-double.s stays under My programs.');
  await expect(page.getByRole('button', { name: 'Open a challenge file…' })).toBeFocused();
  await expect(files).toHaveCount(0);
  await expect(programs(page).locator('option:checked')).toHaveText('cs101-week-3-double.s');
  await goTo(page, 'Code');
  await expect(text(page)).toContainText('addu');
  await expect(section(page)).toHaveCount(0);
});

test('a link opens a challenge beside the learner\'s programs, and says so if there is none', async ({ page }) => {
  await open(page, '/');
  await write(page, 'mine.s', MINE);
  await open(page, '/');
  for (const id of ['sum-array', 'mips32/sum-array']) {
    await open(page, `/?challenge=${id}`);
    await expect(section(page)).toContainText('Sum an array');
    await expect(programs(page).locator('optgroup[label="Open programs"] option')).toHaveText(['factorial.s', 'mine.s', 'sum-array.s']);
    await expect.poll(() => new URL(page.url()).search).toBe('');
  }
  await programs(page).selectOption({ label: 'mine.s' });
  await expect(section(page)).toHaveCount(0);

  await open(page, '/?challenge=no-such-challenge');
  const notice = page.getByRole('main').getByRole('alert').filter({ hasText: 'There is no challenge called “no-such-challenge”. All challenges are on Practice.' });
  await expect(notice).toBeVisible();
  await expect(programs(page).locator('option:checked')).toHaveText('mine.s');
  await notice.getByRole('link', { name: 'See the challenges' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Practice' })).toBeVisible();
  await page.goBack();
  await expect(text(page)).toContainText('42');
});

for (const all of [false, true]) {
  test(`Undo does not bring back a challenge that was deleted on another page${all ? ' with all other work' : ''}`, async ({ page }) => {
    await open(page, '/learn');
    await pick(page, 'Sum an array');
    await replace(page, WRONG);
    await expect.poll(async () => (await kept(page))?.source).toBe(WRONG);
    await goTo(page, 'Memory');
    await expect(page.getByRole('navigation', { name: 'Address space' })).toBeVisible();
    await page.getByRole('button', { name: 'Program menu' }).click();
    if (all) {
      await page.getByRole('menuitem', { name: /^Delete programs and reset/ }).click();
      await page.getByRole('button', { name: 'Delete and reset' }).click();
    } else await page.getByRole('menuitem', { name: 'Delete sum-array.s' }).click();
    await expect(programs(page).getByText('sum-array.s')).toHaveCount(0);

    await pick(page, 'Sum an array');
    await expect(text(page)).toContainText('Leave the sum in');
    await page.locator('.monaco-editor textarea').first().focus();
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+End');
    await page.keyboard.type('# new'); // so that whatever Undo did is there by now
    await expect(text(page)).toContainText('# new');
    await expect(text(page)).toContainText('Leave the sum in');
    await expect(text(page)).not.toContainText('bgtz');
    expect((await kept(page))?.source).not.toContain('bgtz');
  });
}

test('a challenge can be started over, which can be taken back', async ({ page }) => {
  await open(page, '/?challenge=sum-array');
  const again = section(page).getByRole('button', { name: 'Start over' });
  await expect(again).toHaveCount(0);
  await replace(page, WRONG);
  await again.click();
  await expect(section(page).getByRole('heading', { name: 'Sum an array' })).toBeFocused();
  await expect(text(page)).not.toContainText('bgtz');
  await expect(text(page)).toContainText('Leave the sum in');
  await expect(programs(page).locator('optgroup[label="Open programs"] option')).toHaveText(['factorial.s', 'sum-array.s']);
  await page.getByRole('main').getByRole('alert').filter({ hasText: 'sum-array.s is back at its start.' }).getByRole('button', { name: 'Undo' }).click();
  await expect(text(page)).toContainText('bgtz');
  await expect(again).toBeVisible();
  expect((await kept(page))?.source).toBe(WRONG);
});

test('a line in a result leads to that line of the program', async ({ page }) => {
  await open(page, '/?challenge=one-too-many');
  await section(page).getByRole('button', { name: 'Check' }).click();
  const line = section(page).getByRole('listitem').getByRole('button', { name: /^Line \d+$/ }).first();
  const n = (await line.innerText()).slice(5);
  await line.click();
  await expect(page.locator('.monaco-editor .active-line-number')).toHaveText(n);
  await expect(page.locator('.monaco-editor :focus')).toHaveCount(1);
});

test('the settings of a challenge cannot be changed while the machine holds it', async ({ page }) => {
  await open(page, '/');
  await write(page, 'mine.s', MINE);
  await open(page, '/?challenge=no-stalls');
  const says = page.getByText('“Waste no cycles” is measured with these settings'), forwarding = page.getByRole('checkbox', { name: 'Forwarding' });
  await expect(section(page)).toContainText('Cycles are counted with forwarding on, branch predictor always not taken');
  await goTo(page, 'Datapath');
  await expect(forwarding).toBeEnabled(); // opening it changes nothing
  await page.keyboard.press('F10');
  await expect(status(page)).toHaveText(/ · step 1$/);
  await expect(says).toBeVisible();
  await expect(forwarding).toBeDisabled();
  await goTo(page, 'Memory');
  await expect(says).toBeVisible();
  await expect(page.getByLabel('Size')).toBeDisabled();
  await programs(page).selectOption({ label: 'mine.s' });
  await expect(says).toBeVisible();
  await page.keyboard.press('F10');
  await expect(status(page)).toHaveText(/step 1$/);
  await expect(says).toHaveCount(0);
  await expect(page.getByLabel('Size')).toBeEnabled();
});

test('Memory shows the cache of a challenge, also if it is smaller than those to choose from', async ({ page }) => {
  await open(page, '/?challenge=by-rows');
  await expect(section(page)).toContainText('20 cycles for each miss in the data cache of 256 bytes');
  await page.keyboard.press('F10');
  await expect(status(page)).toHaveText(/ · step 1$/);
  await goTo(page, 'Memory');
  for (const [field, value] of [['Size', '256 B'], ['Block', '16 B'], ['Ways', 'direct-mapped']]) await expect(page.getByLabel(field).locator('option:checked')).toHaveText(value);
});

test('the section folds and its tests open with the keyboard, and both stay so on the way back', async ({ page }) => {
  await open(page, '/?challenge=sum-array');
  const fold = section(page).getByRole('button', { name: 'Task and tests' }), tests = section(page).getByRole('list', { name: 'Tests' });
  const second = tests.getByRole('button', { name: /an empty array$/ });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(second).toHaveAttribute('aria-expanded', 'true');
  await expect(tests).toContainText('You see its values if it fails.');
  await fold.focus();
  await page.keyboard.press('Enter');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(tests).toHaveCount(0);
  await section(page).getByRole('button', { name: 'Check' }).click();
  await expect(section(page).getByRole('status')).toBeVisible();
  await expect(section(page).getByRole('status')).not.toBeEmpty();
  await goTo(page, 'Memory');
  await expect(page.getByRole('navigation', { name: 'Address space' })).toBeVisible();
  await goTo(page, 'Code');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
});
