import type { Page } from '@playwright/test';
import { expect, open, test } from './test';

/** What a step must leave where it is, by what it is called here. */
const CODE = {
  header: 'header', control: '[role=toolbar] > *', status: 'header [role=status]', editor: '[aria-label=Editor]', figure: 'svg.fig',
  tab: '[aria-label="Machine state"] [role=tab]', register: '#panel-registers tr', value: '#panel-registers td:last-child',
};
const DATAPATH = {
  header: 'header', control: '[role=toolbar] > *', figure: '[aria-labelledby=sc-h] svg.fig', signal: 'aside tr', does: 'aside td:last-child',
  heading: '#pl-h', stage: '[aria-label^="Pipeline occupancy"] li', slider: 'input[type=range]',
};

/** Where each of them is, in whole pixels, and how far the page scrolls. */
const places = (page: Page, what: Record<string, string>) => page.evaluate((selectors) => {
  const all = Object.entries(selectors).flatMap(([name, selector]) => [...document.querySelectorAll(selector)].map((el, i) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return [`${name} ${i}`, [x, y, width, height].map(Math.round).join(' ')];
  }));
  return Object.fromEntries([...all, ['page', String(document.querySelector('#content')!.scrollHeight)]]) as Record<string, string>;
}, what);

/** Steps on from where the page is, and says what moved on the way, from where to where. */
async function moved(page: Page, what: Record<string, string>, from: number, to: number) {
  const first = await places(page, what), moves = new Set<string>();
  for (const name of Object.keys(what)) expect(Object.keys(first), `${name} is on the page`).toContain(`${name} 0`);
  for (let step = from + 1; step <= to; step++) {
    await page.keyboard.press('F10');
    await expect(page.locator('header [role=status]')).toHaveText(new RegExp(` · step ${step}$`));
    const now = await places(page, what);
    for (const key of Object.keys({ ...first, ...now })) if (now[key] !== first[key]) moves.add(`step ${step}: ${key} from ${first[key]} to ${now[key]}`);
  }
  return [...moves];
}

for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768], [390, 844]]) {
  test(`nothing moves on Code while a program steps, at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, '/?example=factorial&step=9&input=3');
    await page.getByRole('radio', { name: 'Signed', exact: true }).check({ force: true }); // values of every length
    expect(await moved(page, CODE, 9, 44)).toEqual([]);
  });

  test(`nothing moves on Datapath while a program steps, at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, '/datapath?example=bubble&step=5');
    expect(await moved(page, DATAPATH, 5, 45)).toEqual([]);
  });
}

test('a long instruction is set smaller and stays in one line', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/?example=factorial&step=25&input=3');
  const heading = page.getByRole('heading', { level: 1 }), height = async () => (await heading.boundingBox())!.height;
  await expect(heading).toHaveText('Next instruction: slti $t0, $a0, 2');
  const line = await height();
  await page.keyboard.press('F10');
  await expect(heading).toHaveText('Next instruction: beq $t0, $zero, recurse');
  expect(await height()).toBe(line);
  expect(await heading.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
