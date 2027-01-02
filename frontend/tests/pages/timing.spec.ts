import type { Page } from '@playwright/test';
import { draft, expect, open, test } from './test';

const FACTORIAL = '?example=factorial&step=22&input=3';

/** Opens a page by its link and waits until it has taken the place of the one before, which can have the same settings. */
const go = async (page: Page, name: string) => {
  await page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${name.toLowerCase()}/?(\\?.*)?$`));
};
/** The configuration that the browser keeps, which is the one that the simulator took last. */
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('mips-studio.config.v1') || 'null'));
const diagramOf = (page: Page) => page.getByRole('img', { name: /^Multi-cycle pipeline diagram/ });

/** The rows of Table 1 on Profile: what the cycles were spent on, and how many. */
async function spent(page: Page) {
  const table = page.getByRole('table').filter({ hasText: 'Cycles spent on' });
  await expect(table).toBeVisible();
  return table.locator('tbody tr').evaluateAll((rows) => rows.map((r) => [...r.querySelectorAll('td')].map((c) => c.innerText.trim())).map(([what, n]) => [what, Number(n)] as const));
}

test('a miss penalty of the data cache comes back as cycles on Profile', async ({ page }) => {
  await open(page, `/profile${FACTORIAL}`);
  const before = await spent(page);
  expect(before.map(([what]) => what)).not.toContain('Waiting for the data cache');

  await go(page, 'Memory');
  const penalty = page.getByLabel('Miss penalty, in cycles');
  await expect(penalty).toHaveValue('0');
  await penalty.focus();
  await penalty.press('Control+A');
  await penalty.pressSequentially('20');
  expect(await saved(page)).toBeNull(); // nothing is taken while it is typed
  await penalty.press('Enter');
  await expect.poll(async () => (await saved(page))?.l1d.miss_penalty).toBe(20);
  await expect(penalty).toHaveValue('20');
  await page.getByRole('radio', { name: 'L1 instruction' }).check();
  await expect(penalty).toHaveValue('0'); // each cache has its own

  await go(page, 'Profile');
  const after = await spent(page), cycles = Object.fromEntries(after);
  expect(after.map(([what]) => what)).toEqual([...before.slice(0, 3).map(([what]) => what),
    'Waiting for the instruction cache', 'Waiting for the data cache', 'Waiting for a slow instruction in EX', ...before.slice(3).map(([what]) => what)]);
  expect(cycles).toMatchObject({ 'Waiting for the instruction cache': 0, 'Waiting for the data cache': 40, 'Waiting for a slow instruction in EX': 0 }); // two misses
  const [total, ...parts] = after.map(([, n]) => n).reverse();
  expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
  expect(total).toBe(before[before.length - 1][1] + 40);
});

test('a slow multiplication is drawn as long as it lasts, and what waits behind it too', async ({ page }) => {
  await draft(page, '.text\nmain: li $t0, 6\n mult $t0, $t0\n mflo $t1\n nop\n');
  await open(page, '/datapath');
  await page.keyboard.press('F5');
  await expect(page.locator('header [role=status]')).toHaveText(/^Finished/);
  const held = diagramOf(page).getByText(/^held /);
  await expect(held).toHaveCount(0);
  const cycles = page.getByLabel('Integer multiply, in cycles');
  await cycles.fill('4');
  await cycles.press('Tab');
  await expect(page.getByLabel('Integer divide, in cycles')).toBeFocused();
  await expect(held).toHaveText(['held 3', 'held 3', 'held 3']);
  await expect(page.getByText(/^Slow instruction: /)).toBeVisible();
  await cycles.press('ArrowDown'); // each step of the arrows is taken at once
  await expect(held).toHaveText(['held 2', 'held 2', 'held 2']);
  await expect(cycles).toHaveValue('3');
});

test('a slow division is drawn as long as it lasts', async ({ page }) => {
  await draft(page, '.text\nmain: li $t0, 6\n div $t0, $t0\n mflo $t1\n');
  await open(page, '/datapath');
  await page.keyboard.press('F5');
  await expect(page.locator('header [role=status]')).toHaveText(/^Finished/);
  const cycles = page.getByLabel('Integer divide, in cycles');
  await cycles.fill('9');
  await cycles.press('Enter');
  await expect(diagramOf(page).getByText(/^held /)).toHaveText(['held 8', 'held 8']);
  await expect.poll(async () => (await saved(page))?.ex_cycles.divide).toBe(9);
});

test('a number out of range is refused with a message, and the old one stays', async ({ page }) => {
  await open(page, `/datapath${FACTORIAL}`);
  const cycles = page.getByLabel('Integer divide, in cycles'), notice = page.getByRole('main').getByRole('alert');
  for (const text of ['101', '0', '']) {
    await cycles.fill(text);
    await cycles.press('Enter');
    await expect(notice).toContainText('“Integer divide, in cycles” takes a whole number from 1 to 100');
    await expect(cycles).toHaveValue('1');
    await notice.getByRole('button', { name: 'Dismiss' }).click();
  }
  expect(await saved(page)).toBeNull();
});

test('a long wait does not make the pipeline diagram long', async ({ page }) => {
  await open(page, `/memory${FACTORIAL}`);
  await page.getByRole('radio', { name: 'L1 instruction' }).check();
  const penalty = page.getByLabel('Miss penalty, in cycles');
  await penalty.fill('1000');
  await penalty.press('Enter');
  await expect.poll(async () => (await saved(page))?.l1i.miss_penalty).toBe(1000);
  await go(page, 'Datapath');
  const diagram = diagramOf(page);
  await expect(diagram.getByText('held 1000').first()).toBeAttached();
  await expect(diagram.getByText('…').first()).toBeAttached();
  expect(Number(await diagram.getAttribute('width'))).toBeLessThan(5000);
});

test('branches resolved in MEM let the wrong instructions get to EX', async ({ page }) => {
  await open(page, `/datapath${FACTORIAL}`);
  const idle = diagramOf(page).locator('.ulabel.idle'); // the stages of flushed instructions
  await expect(idle).toHaveText(['IM', 'IM', 'IM']);
  await page.getByLabel('Branches resolved in').selectOption('MEM');
  await expect(idle.filter({ hasText: 'ALU' })).not.toHaveCount(0);
});

test('Memory marks the block that is replaced next, by the policy', async ({ page }) => {
  // Two blocks of set 0, and the first one is read again: used last, and still the oldest
  await draft(page, '.data\nspace: .space 4096\n.text\nmain: la $t0, space\n lw $t1, 0($t0)\n lw $t1, 2048($t0)\n lw $t1, 0($t0)\n');
  await open(page, '/memory');
  await page.keyboard.press('F5');
  await expect(page.locator('header [role=status]')).toHaveText(/^Finished/);
  const next = page.getByRole('main').getByText('next', { exact: true }), policy = page.getByLabel('Replacement');
  const column = () => next.evaluate((el) => (el.closest('td') as HTMLTableCellElement).cellIndex);
  await expect(next).toHaveCount(1);
  expect(await column()).toBe(2); // way 1
  await expect(page.getByText('the block that was used longest ago')).toBeVisible();
  await policy.selectOption('FIFO');
  await expect(page.getByText('the block that came in first')).toBeVisible();
  expect(await column()).toBe(1); // way 0
  await policy.selectOption('random');
  await expect(page.getByText('replaces one of the blocks at random')).toBeVisible();
  await expect(next).toHaveCount(0);
});

test('numbers of a run too long to time again say which settings they were counted with', async ({ page }) => {
  await draft(page, '.data\nw: .word 1\n.text\nmain: li $t0, 70000\n la $t1, w\nloop: lw $t2, 0($t1)\n addiu $t0, $t0, -1\n bnez $t0, loop\n');
  await open(page, '/memory');
  await page.keyboard.press('F5');
  await expect(page.locator('header [role=status]')).toHaveText(/^Finished/, { timeout: 45_000 });
  const old = page.getByRole('main').locator('p', { hasText: /^Counted with the settings before:/ }), ways = page.getByRole('columnheader', { name: /^Way/ });
  const split = page.getByRole('img', { name: /^Address split/ }), bits = await split.getAttribute('aria-label');
  await expect(old).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Ways' }).selectOption('4');
  await expect(old).toContainText('4 KiB in blocks of 16 B, 2-way, LRU, write-back, miss penalty 0.');
  await expect(ways).toHaveCount(2); // the cache as it is, not as it will be
  await expect(split).toHaveAttribute('aria-label', bits!);
  await page.getByRole('radio', { name: 'L1 instruction' }).check();
  await expect(old).toHaveCount(0);

  await go(page, 'Profile');
  await expect(old).toContainText('before: another L1 data cache. The new ones');
  await page.getByLabel('Branch predictor').selectOption('2bit');
  await expect(old).toContainText('before: branch predictor always not taken, another L1 data cache.');
  await go(page, 'Datapath');
  await expect(old).toBeVisible();
});

test('the timing settings fit on a phone and at 400% zoom', async ({ page }) => {
  await open(page, `/datapath${FACTORIAL}`);
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [route, labels] of [
      ['Datapath', ['Forwarding', 'Branch predictor', 'Branches resolved in', 'Integer multiply, in cycles', 'Integer divide, in cycles']],
      ['Memory', ['Replacement', 'Write policy', 'Miss penalty, in cycles']],
      ['Profile', ['Forwarding', 'Branch predictor', 'Branches resolved in', 'Integer multiply, in cycles', 'Integer divide, in cycles']],
    ] as const) {
      await go(page, route);
      for (const label of labels) {
        await expect(page.getByLabel(label)).toBeVisible();
        const box = (await page.getByLabel(label).boundingBox())!;
        expect(box.x, `${label}, ${width} pixels`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${label}, ${width} pixels`).toBeLessThanOrEqual(width);
        if (label !== 'Forwarding') expect(box.height, label).toBeGreaterThanOrEqual(24);
      }
    }
  }
});
