import { expect, PAGES, test } from './test';

test('a link to any page has a title, a text and a picture for its preview', async ({ page }) => {
  for (const path of Object.keys(PAGES)) {
    await page.goto(path);
    const tag = async (name: string) => (await page.locator(`meta[property="${name}"], meta[name="${name}"]`).getAttribute('content')) ?? '';
    expect(await tag('og:title'), path).toBe(await page.title());
    expect(await tag('og:description'), path).toBe(await tag('description'));
    expect(await tag('twitter:card'), path).toBe('summary_large_image');
    expect(await tag('og:image:alt'), path).toMatch(/^Opcodile/);
    const image = new URL(await tag('og:image')); // whole, as whoever makes the preview asks for it on its own
    expect(image.protocol, path).toBe('https:');
    const answer = await page.request.get(new URL(image.pathname, page.url()).href);
    expect(answer.headers()['content-type'], path).toBe('image/png');
    const png = await answer.body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)], path).toEqual([1280, 640]);
  }
});
