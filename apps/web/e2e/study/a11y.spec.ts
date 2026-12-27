import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { selectedQ1, startStudy } from './flows';

test('F-10.2 F-10.3 checks a live task at 390 px and equivalent 200 percent reflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await startStudy(page);
  await expect(page.getByRole('button', { name: 'Chốt câu trả lời' })).toBeVisible();
  for (const width of [390, 320, 195]) {
    await page.setViewportSize({ width, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter(({ impact }) => impact === 'critical' || impact === 'serious')).toEqual([]);
});

test('F-10.4 F-10.6 displays a keyboard focus ring and respects reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await startStudy(page);
  const option = page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio').first();
  await option.focus();
  await page.keyboard.press('Space');
  await expect(option).toBeChecked();
  await expect(option.locator('..')).toHaveCSS('outline-style', 'solid');
  const durations = await page.getByRole('button', { name: 'Chốt câu trả lời' }).evaluate((node) => {
    const css = getComputedStyle(node);
    return [css.animationDuration, css.transitionDuration].flatMap((value) => value.split(',').map((time) => parseFloat(time) * (time.trim().endsWith('ms') ? 1 : 1000)));
  });
  expect(Math.max(...durations)).toBeLessThanOrEqual(150);
});

test('F-10.4 focus moves to the question after locking with the keyboard', async ({ page }) => {
  await startStudy(page);
  await selectedQ1(page);
  await page.getByRole('button', { name: 'Chốt câu trả lời' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Phản hồi từ AI', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});
