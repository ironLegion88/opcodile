import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, open, programs, test, write } from './test';

const MINE = '.text\nmain:\n  addiu $t0, $zero, 42\n  addiu $t0, $t0, 1\n';
const strip = (page: Page) => page.getByRole('tablist', { name: 'Programs' });
const tabs = (page: Page) => strip(page).getByRole('tab');
const text = (page: Page) => page.locator('.monaco-editor .view-lines');

/** Code with three programs in the strip: mine.s, factorial.s and an empty one, which is in front. */
async function three(page: Page, more = '') {
  await open(page, `/${more}`);
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); // the example of this first visit goes
  await write(page, 'mine.s', MINE);
  await open(page, `/${more}`);
  await programs(page).selectOption('factorial');
  await expect(text(page)).toContainText('# factorial.s');
  await page.getByRole('button', { name: 'New empty program' }).click();
  await expect(tabs(page)).toHaveText(['mine.s', 'factorial.s', 'untitled.s']);
}

const menu = async (page: Page, item: string | RegExp) => {
  await page.getByRole('button', { name: 'Program menu' }).click();
  await page.getByRole('menuitem', { name: item }).click();
};

test('the tabs are one stop: the arrow keys move between them, and Enter brings a program to the front', async ({ page }) => {
  await three(page);
  const [mine, factorial, empty] = ['mine.s', 'factorial.s', 'untitled.s'].map((name) => page.getByRole('tab', { name }));
  await expect(empty).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'untitled.s' }).locator('.monaco-editor')).toBeVisible();
  await expect(strip(page).locator('[tabindex="0"]')).toHaveCount(1);
  await empty.focus();
  await page.keyboard.press('ArrowRight');
  await expect(mine).toBeFocused();
  await expect(empty).toHaveAttribute('aria-selected', 'true'); // nothing has changed yet
  await page.keyboard.press('ArrowRight');
  await expect(factorial).toBeFocused();
  await page.keyboard.press('End');
  await expect(empty).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(mine).toHaveAttribute('aria-selected', 'true');
  await expect(mine).toBeFocused();
  await expect(text(page)).toContainText('42');
  await expect(programs(page).locator('option:checked')).toHaveText('mine.s');

  await text(page).click();
  await page.keyboard.press('Control+M');
  await page.keyboard.press('Shift+Tab');
  await expect(mine).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Control+M');
});

test('Delete and the cross close a tab, and the focus goes to its neighbour', async ({ page }) => {
  await three(page);
  const tab = (name: string) => page.getByRole('tab', { name });
  await tab('untitled.s').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Delete'); // one that is not in front
  await expect(tab('factorial.s')).toBeFocused();
  await expect(tab('untitled.s')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('mine.s is closed, not deleted');
  await page.keyboard.press('End');
  await page.keyboard.press('Delete');
  await expect(tab('factorial.s')).toBeFocused();
  await expect(tab('factorial.s')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Delete'); // the last one
  await expect(tabs(page)).toHaveText(['untitled.s']);
  await expect(tab('untitled.s')).toBeFocused();

  await programs(page).selectOption({ label: 'mine.s' });
  await expect(text(page)).toContainText('42');
  await text(page).click();
  const cross = tab('mine.s').getByTitle('Close mine.s'), box = (await cross.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
  await cross.click();
  await expect(tabs(page)).toHaveText(['untitled.s']);
  await expect(page.locator('.monaco-editor :focus')).toHaveCount(1); // whoever was typing goes on
});

test('a tab says that the simulator holds its program', async ({ page }) => {
  await three(page);
  await page.getByRole('tab', { name: 'mine.s' }).click();
  await expect(page.locator('header [role=status]')).toHaveText(/^(Ready|Loaded) · /);
  await page.keyboard.press('F10');
  await expect(page.getByRole('tab', { name: 'mine.s (paused at step 1)' })).toBeVisible();
  await page.getByRole('tab', { name: 'factorial.s' }).click();
  await expect(page.getByRole('tab', { name: 'factorial.s', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'mine.s (paused at step 1)' })).toBeVisible();
});

test('the commands of the editor change the program and its breakpoints', async ({ page }) => {
  await three(page);
  await text(page).click();
  const front = strip(page).getByRole('tab', { selected: true });
  await page.keyboard.press('Control+K');
  await page.keyboard.press('PageDown');
  await expect(front).toHaveText('mine.s');
  await expect(page.locator('.monaco-editor :focus')).toHaveCount(1);
  await page.keyboard.press('Control+K');
  await page.keyboard.press('PageUp');
  await expect(front).toHaveText('untitled.s');
  await page.keyboard.press('F9');
  await expect(page.locator('.bp-glyph')).toHaveCount(1);
  await page.keyboard.press('F9');
  await expect(page.locator('.bp-glyph')).toHaveCount(0);
  await page.keyboard.press('F1');
  await page.keyboard.type('Close This Program');
  await page.keyboard.press('Enter');
  await expect(tabs(page)).toHaveText(['mine.s', 'factorial.s']);

  // They still work after another page, when the editor is a new one
  const modes = page.getByRole('navigation', { name: 'Modes' });
  await modes.getByRole('link', { name: 'Memory', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Address space' })).toBeVisible();
  await modes.getByRole('link', { name: 'Code', exact: true }).click();
  await text(page).click();
  const before = await front.textContent();
  await page.keyboard.press('Control+K');
  await page.keyboard.press('PageDown');
  await expect(front).not.toHaveText(before!);
});

test('many tabs scroll by themselves, and the front one is in view', async ({ page }) => {
  await open(page, '/');
  for (const id of await programs(page).locator('optgroup[label=Examples] option').evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value))) {
    await programs(page).selectOption(id);
  }
  const wide = await strip(page).evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(wide).toBeGreaterThan(100);
  await expect(tabs(page).last()).toBeInViewport({ ratio: 1 });
  await tabs(page).last().focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(tabs(page).first()).toBeInViewport({ ratio: 1 });
  // The strip stays where it is when others are closed
  await tabs(page).last().click();
  await expect(tabs(page).last()).toHaveAttribute('aria-selected', 'true');
  await strip(page).evaluate((el) => { el.scrollLeft = 0; });
  const many = await tabs(page).count();
  await tabs(page).first().getByTitle(/^Close /).click();
  await expect(tabs(page)).toHaveCount(many - 1);
  expect(await strip(page).evaluate((el) => el.scrollLeft)).toBe(0);
  expect(await page.evaluate(() => [document.documentElement, document.getElementById('content')!].map((el) => el.scrollWidth - el.clientWidth))).toEqual([0, 0]);
});

test('a program is renamed, before anything is typed too, and not to a name that is taken', async ({ page }) => {
  await three(page);
  await menu(page, 'Rename untitled.s');
  const dialog = page.getByRole('dialog', { name: 'Rename untitled.s' }), name = dialog.getByLabel('Name');
  await expect(name).toBeFocused();
  await page.keyboard.type('lab2'); // over the part before the dot
  await expect(name).toHaveValue('lab2.s');
  await name.fill('mine.s');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toHaveText('Another program is called mine.s already.');
  await expect(name).toHaveAccessibleDescription('Another program is called mine.s already.');
  await name.fill('');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toHaveText('A program needs a name.');
  await name.fill('lab2.s');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(tabs(page)).toHaveText(['mine.s', 'factorial.s', 'lab2.s']);
  await expect(page.getByRole('button', { name: 'Program menu' })).toBeFocused();
  await menu(page, 'Duplicate lab2.s');
  await expect(tabs(page)).toHaveText(['mine.s', 'factorial.s', 'lab2.s · empty', 'lab2.s']);
});

test('a long name leaves the program menu in the window', async ({ page }) => {
  await open(page, '/');
  const long = `${'a-long-name-'.repeat(6)}.s`;
  await write(page, long, MINE);
  await open(page, '/');
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.getByRole('button', { name: 'Program menu' }).click();
    for (const item of await page.getByRole('menuitem').all()) {
      const box = (await item.boundingBox())!;
      expect(box.x, `${width}px`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${width}px`).toBeLessThanOrEqual(width);
    }
    await page.getByRole('menuitem', { name: `Close ${long}` }).press('Escape');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}px`).toBe(0);
  }
});

test('My programs opens, renames and deletes, and takes a deletion back', async ({ page }) => {
  await three(page);
  await page.getByRole('tab', { name: 'mine.s' }).click();
  await menu(page, 'Duplicate mine.s');
  await expect(tabs(page)).toHaveCount(4);
  await menu(page, 'My programs');
  const dialog = page.getByRole('dialog', { name: 'My programs' }), rows = dialog.getByRole('listitem');
  await expect(rows).toHaveCount(2); // the example and the empty one are not the learner's
  await expect(rows.first()).toContainText('mine-2.s');
  await expect(rows.first()).toContainText(/Changed today, \d\d:\d\d · in the editor/);

  await rows.nth(1).getByRole('button', { name: 'Rename mine.s' }).press('Enter');
  await page.keyboard.type('old');
  await page.keyboard.press('Enter');
  await expect(rows.nth(1)).toContainText('old.s'); // where it was
  await expect(rows.nth(1).getByRole('button', { name: 'Rename old.s' })).toBeFocused();

  await rows.first().getByRole('button', { name: 'Delete mine-2.s' }).press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows.first().getByRole('button', { name: 'Delete old.s' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await expect(dialog.getByRole('status')).toHaveText('old.s was deleted.');
  await dialog.getByRole('button', { name: 'Undo' }).press('Enter');
  await expect(rows.first().getByRole('button', { name: 'Delete old.s' })).toBeFocused();
  await expect(dialog.getByRole('status')).toHaveText('mine-2.s was deleted.');
  await dialog.getByRole('button', { name: 'Undo' }).press('Enter');
  await expect(rows).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download old.s' }).click()]);
  expect(file.suggestedFilename()).toBe('old.s');
  await dialog.getByRole('button', { name: 'Open old.s' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('tab', { name: 'old.s' })).toHaveAttribute('aria-selected', 'true');
  await expect(text(page)).toContainText('42');
});

for (const theme of ['light', 'dark']) {
  test(`axe finds nothing in the tabs and the dialogs, and narrow windows have no strip, ${theme}`, async ({ page }) => {
    await three(page, `?theme=${theme}`);
    const found: string[] = [];
    const look = async (where: string) => {
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      found.push(...violations.flatMap((v) => v.nodes.map((n) => `${where}: ${v.id}: ${n.target.join(' ')}: ${n.any[0]?.message ?? v.help}`)));
    };
    await page.getByRole('tab', { name: 'mine.s' }).click();
    await expect(page.locator('header [role=status]')).toHaveText(/^(Ready|Loaded) · /);
    await page.keyboard.press('F10');
    await expect(page.getByRole('tab', { name: 'mine.s (paused at step 1)' })).toBeVisible();
    for (const width of [1440, 820, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const there = width >= 768;
      await expect(strip(page)).toBeVisible({ visible: there });
      await expect(page.getByRole('tabpanel', { name: 'mine.s' })).toHaveCount(there ? 1 : 0);
      await look(`${width}px`);
      for (const [item, name] of [['My programs', 'My programs'], ['Rename mine.s', 'Rename mine.s']]) {
        await menu(page, item);
        const dialog = page.getByRole('dialog', { name });
        await expect(dialog).toBeVisible();
        expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), `${name}, ${width}px`).toBe(0);
        await look(`${name}, ${width}px`);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }
    }
    await page.setViewportSize({ width: 1000, height: 390 });
    await expect(strip(page)).toBeHidden();
    expect(found).toEqual([]);
  });
}

test('the marks of errors are there again when a program comes back', async ({ page }) => {
  await three(page);
  await text(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('nonsense ');
  await page.keyboard.press('Escape');
  await expect(page.locator('.squiggly-error')).not.toHaveCount(0);
  await page.getByRole('tab', { name: 'mine.s' }).click();
  await expect(text(page)).toContainText('42');
  await expect(page.locator('.squiggly-error')).toHaveCount(0);
  await page.getByRole('tab', { name: 'untitled.s' }).click();
  await expect(page.locator('.squiggly-error')).not.toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Assembly errors' })).toBeVisible();
});

test('Memory says whose data it shows when the program in the machine has not run', async ({ page }) => {
  await open(page, '/');
  await programs(page).selectOption('bubble');
  await expect(page.locator('header [role=status]')).toHaveText(/^Loaded · /);
  await page.getByRole('button', { name: 'New empty program' }).click();
  await expect(programs(page).locator('option:checked')).toHaveText('untitled.s');
  await page.getByRole('navigation', { name: 'Modes' }).getByRole('link', { name: 'Memory', exact: true }).click();
  await expect(page.getByRole('main').getByText('The machine still holds bubble_sort.s, which has not run yet.')).toBeVisible();
});
