import { expect, test } from '@playwright/test';

test('scrolling past the header keeps the page at the requested position', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto('/');
  await expect(page.locator('#home-hero-title')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const header = page.locator('.site-header');
  const initialHeight = await header.evaluate(
    (element) => element.offsetHeight
  );

  for (const top of [48, 121, 220, 600, 121, 0]) {
    await page.evaluate(async (position) => {
      window.scrollTo({ top: position, behavior: 'instant' });
      await new Promise(requestAnimationFrame);
      await Promise.all(
        document
          .querySelector('.site-header')
          .getAnimations({ subtree: true })
          .map((animation) => animation.finished.catch(() => {}))
      );
      await new Promise(requestAnimationFrame);
    }, top);

    expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(top, 0);
    expect(await header.evaluate((element) => element.offsetHeight)).toBe(
      initialHeight
    );
  }
});

test('editing header search preserves the scroll position on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 428, height: 926 });
  await page.goto('/');
  await expect(page.locator('#home-hero-title')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const search = page.getByRole('combobox', { name: 'Поиск по каталогу' });
  const top = await page.evaluate(async () => {
    window.scrollTo({ top: 2300, behavior: 'instant' });
    await new Promise(requestAnimationFrame);
    return window.scrollY;
  });
  expect(top).toBeGreaterThan(0);

  const field = await search.boundingBox();
  await page.mouse.click(field.x + field.width / 2, field.y + field.height / 2);
  await expect(search).toBeFocused();
  for (const key of ['v', 'v', 'g', 'Backspace', 'Backspace', 'Backspace']) {
    await search.press(key);
    expect(await page.evaluate(() => window.scrollY)).toBe(top);
  }
  await expect(search).toBeEmpty();
});
