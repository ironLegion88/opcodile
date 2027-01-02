import { readFileSync } from 'node:fs';
import { test as base, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';

export { expect };

/** The pages that the navigation leads to, with what each is called. */
export const MODES = { '/': 'Code', '/datapath': 'Datapath', '/memory': 'Memory', '/profile': 'Profile', '/convert': 'Convert', '/learn': 'Learn' } as const;
/** All pages, with the one for an address that leads to none. */
export const PAGES = { ...MODES, '/practice': 'Practice', '/no-such-page': 'Missing' } as const;

/** `agent` is what the browser says it is, where that must be something else than it would say. */
export interface Options { agent: string | undefined }

/**
 * Two errors that do no harm. Monaco leaves the first one uncaught when a program goes within 50 ms of a move of the cursor,
 * for which it looks for equal words; the second only says that a change of size is dealt with in the next frame.
 */
const HARMLESS = /^(Unhandled Promise Rejection: )?Canceled: Canceled$|^(Error: )?ResizeObserver loop /;

/** Whether an address is one of those that the tests open because there is no page. The browser logs that as an error. */
const isMissing = (url: string) => /no-such-page(\?|$)/.test(url);

/**
 * Pages of one browser context per worker, so that only the first one downloads the simulator. A page starts without a
 * draft or settings, and an error in its console fails the test.
 */
export const test = base.extend<{ page: Page }, { warm: BrowserContext } & Options>({
  agent: [undefined, { scope: 'worker', option: true }],
  warm: [async ({ browser, agent }, run) => {
    const context = await browser.newContext({ userAgent: agent });
    await run(context);
    await context.close();
  }, { scope: 'worker' }],
  page: async ({ warm, viewport, baseURL, browserName }, run) => {
    const page = await warm.newPage(), errors: string[] = [];
    // Firefox and WebKit report every request that ends because its page is left, WebKit also when the next page has begun
    let leaving = false;
    const note = (error: string) => { if (!leaving && !HARMLESS.test(error)) errors.push(error); };
    page.on('console', (m) => { if (m.type() === 'error' && !isMissing(m.location().url)) note(m.text()); });
    page.on('pageerror', (e) => note(String(e)));
    page.on('request', (r) => { if (r.isNavigationRequest()) leaving = browserName !== 'chromium'; }); // also by a link or Back
    page.on('domcontentloaded', () => { leaving = false; });
    if (viewport) await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const goto = page.goto.bind(page);
    page.goto = (path, options) => { leaving = browserName !== 'chromium'; return goto(new URL(path, baseURL).href, options); };
    await run(page);
    await page.evaluate(() => localStorage.clear());
    await page.close();
    expect(errors).toEqual([]);
  },
});

/** Where earlier releases kept the program. The app takes it over and opens it, which is the shortest way to have one. */
const EARLIER = 'mips-studio.source.v1';
const program = (name: string, source: string, breakpoints: number[]) => JSON.stringify({ fileName: name, source, exampleId: null, breakpoints });

/** Makes a program the one that the next page opened in this tab starts with. */
export const draft = (page: Page, source: string, name = 'mine.s', breakpoints: number[] = []) =>
  page.addInitScript(([key, value]) => localStorage.setItem(key, value), [EARLIER, program(name, source, breakpoints)]);

/** Gives the browser a program of the learner's, which the next page that is opened shows. The page must be at the site already. */
export const write = (page: Page, name: string, source: string) => page.evaluate(([key, value]) => localStorage.setItem(key, value), [EARLIER, program(name, source, [])]);

/** The program in the editor, as the browser keeps it; null if it is an example or an empty one as it came. */
export const kept = (page: Page) => page.evaluate(() => {
  const { left } = JSON.parse(sessionStorage.getItem('opcodile.layout.v1')!) as { left: { front: string } };
  return JSON.parse(localStorage.getItem(`opcodile.doc.v1.${left.front}`)!) as { name: string; source: string; breakpoints: number[] } | null;
});

/** Replaces the text in the editor, as by pasting. Not with insertText(), for which the editor indents the lines, and which Firefox does twice. */
export async function replace(page: Page, source: string) {
  await page.locator('.monaco-editor textarea').first().focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.evaluate((text) => {
    const { editor } = (window as unknown as { monaco: { editor: { getEditors(): { trigger(by: string, command: string, args: object): void }[] } } }).monaco;
    editor.getEditors()[0].trigger('keyboard', 'paste', { text, pasteOnNewLine: false });
  }, source);
  await expect.poll(async () => (await kept(page))?.source).toBe(source);
}

/** The challenge in a file of its own that the specification shows: "Twice as much", with one test. */
export const challengeFile = () => /```toml\n((?:(?!```)[^])*starter = (?:(?!```)[^])*)```/.exec(readFileSync('../docs/spec/challenge-v1.md', 'utf8').replace(/\r/g, ''))![1];

/** Opens a challenge from a file on Practice. */
export async function chooseChallenge(page: Page, content: string, name = 'week-3.toml') {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open a challenge file…' }).click()]);
  await chooser.setFiles({ name, mimeType: 'application/toml', buffer: Buffer.from(content) });
}

/** The header's list of programs. */
export const programs = (page: Page) => page.getByRole('combobox', { name: 'Program', exact: true });

/** Opens an address and waits until the simulator has assembled the program, or stepped to where the link says, and the page shows it. */
export async function open(page: Page, address: string) {
  const { pathname, searchParams: link } = new URL(address, 'http://page');
  await page.goto(address);
  // With input in the link, the program waits for it for a moment on its way to the step
  const there = link.has('challenge') ? /^Ready|^\d+ assembly errors?$/ // one that begins without an instruction has no number of them
    : link.has('input') ? new RegExp(` · step ${link.get('step')}$`) : link.has('step') ? /^(Paused|Finished|Waiting for .+ in the console|Stopped)/ : /^(Ready|Loaded) · |^\d+ assembly errors?$/;
  await expect(page.locator('header [role=status]')).toHaveText(there, { timeout: 60_000 });
  // A link's program is "Ready" before it is loaded; until then the page ignores Run and Step, also from the keyboard
  await expect(page.locator('[role=toolbar] [title$="(F5)"][aria-disabled=true]')).toHaveCount(0);
  if (pathname === '/convert') await expect(page.getByRole('radio', { name: /^Read the bits of/ }).first()).toBeAttached(); // assembled on its own
}

/**
 * Presses a key that scrolls an element, and gives its scrollTop once it has come to rest. Chrome animates the way there,
 * and drops a key that is pressed between the last step and the end of it.
 */
export async function scroll(element: Locator, key: string) {
  const scrolling = await element.evaluateHandle((el) => ({
    ended: new Promise<number>((done) => el.addEventListener('scrollend', () => done(el.scrollTop), { once: true })),
  }));
  await element.page().keyboard.press(key);
  return scrolling.evaluate(({ ended }) => ended);
}
