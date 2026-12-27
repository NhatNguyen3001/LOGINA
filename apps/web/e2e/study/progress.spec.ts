import { expect, test } from '@playwright/test';
import { lockQ1, startStudy } from './flows';

for (const [width, steps] of [[1024, 6], [390, 6], [375, 1], [360, 1], [320, 1]] as const) {
  test(`F-08.8 progress, time left, pause and exit share one line at ${width} px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/study/_gallery?screen=S18a');
    await expect(page.locator('.study-progress small')).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await expect(page.locator('.study-track span:visible')).toHaveCount(steps);
    const bar = (await page.locator('.study-top').boundingBox())!;
    const track = (await page.locator('.study-track').boundingBox())!;
    const now = (await page.locator('[data-step="now"]').boundingBox())!;
    const pause = (await page.getByRole('button', { name: 'Tạm dừng', exact: true }).boundingBox())!;
    const exit = (await page.getByRole('button', { name: 'Thoát', exact: true }).boundingBox())!;
    expect(track.x + track.width).toBeLessThanOrEqual(pause.x);
    expect(now.x + now.width).toBeLessThanOrEqual(pause.x);
    expect(Math.abs(pause.y + pause.height / 2 - exit.y - exit.height / 2)).toBeLessThanOrEqual(1);
    expect(pause.height).toBeLessThanOrEqual(50);
    expect(bar.height).toBeLessThanOrEqual(72);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.locator('.study-top').screenshot({ path: testInfo.outputPath(`bar-${width}.png`) });
  });
}

test('F-08.8 the top bar stays in view on a task and a skipped question looks like an answered one', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await startStudy(page);
  const now = page.locator('[data-step="now"]');
  await expect(now).toHaveText('Câu 1 / 3');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect((await page.locator('.study-top').boundingBox())!.y).toBe(0);
  await page.getByRole('button', { name: 'Bỏ qua câu này' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Bỏ qua câu này' }).click();
  await expect(now).toHaveText('Câu 2 / 3');
  await expect(page.locator('[data-step="over"]')).toHaveText(['1']);
  await expect(page.locator('[data-step="next"]')).toHaveText(['3']);
  await page.screenshot({ path: testInfo.outputPath('second-question.png') });
});

test('F-08.8 a keyboard user moving back up the page never lands behind the top bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await startStudy(page);
  await lockQ1(page);
  await expect(page.getByRole('button', { name: 'Gửi câu trả lời cuối cùng' })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.getByRole('button', { name: 'Bỏ qua câu này' }).focus();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Shift+Tab');
    const place = await page.evaluate(() => {
      const item = document.activeElement!;
      const bar = document.querySelector('.study-top')!;
      return { inBar: bar.contains(item), top: (item.closest('label') ?? item).getBoundingClientRect().top, bar: bar.getBoundingClientRect().bottom };
    });
    if (!place.inBar) expect(place.top).toBeGreaterThanOrEqual(place.bar);
  }
});
