import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const previews = [
  'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S08b', 'S09', 'S09b', 'S09c',
  'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S15b', 'S16', 'S17', 'S18a', 'S18b', 'S18c',
  'S18d', 'S18e', 'S18f', 'S18g', 'S18h',
];

for (const id of previews) {
  test(`F-01.3 F-01.4 F-01.5 ${id} renders without errors, passes axe and fits 390 px`, async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(error.message));

    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto('/study/_gallery?screen=' + id);
    const preview = page.locator('[data-screen="' + id + '"]');
    await expect(preview).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
    if (id === 'S12') await expect(page.getByRole('alertdialog')).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: testInfo.outputPath(id + '-1024.png'), fullPage: true, animations: 'disabled' });

    await page.setViewportSize({ width: 390, height: 900 });
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target }) => target) }))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (id === 'S12') {
      const dialog = page.getByRole('alertdialog');
      const stay = dialog.getByRole('button', { name: 'Ở lại' });
      const exit = dialog.getByRole('button', { name: 'Thoát', exact: true });
      await expect(stay).toBeFocused();
      const stayBox = (await stay.boundingBox())!;
      const exitBox = (await exit.boundingBox())!;
      expect(stayBox.y).toBeLessThan(exitBox.y);
      expect(stayBox.width).toBe(exitBox.width);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(page.getByRole('button', { name: 'Thoát', exact: true })).toBeFocused();
      await page.getByRole('button', { name: 'Thoát', exact: true }).click();
    }
    await page.screenshot({ path: testInfo.outputPath(id + '-390.png'), fullPage: true, animations: 'disabled' });
    await page.setViewportSize({ width: 195, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), id + ' at 200% reflow').toBeLessThanOrEqual(195);
    expect(errors).toEqual([]);
  });
}

test('F-01.1 a study URL outside the study routes uses the study not-found screen', async ({ page }) => {
  await page.goto('/teacher');
  await expect(page.getByRole('heading', { name: 'Không có trang này.' })).toBeVisible();
  await page.getByRole('link', { name: 'Về trang đầu' }).click();
  await expect(page).toHaveURL('/study');
});
