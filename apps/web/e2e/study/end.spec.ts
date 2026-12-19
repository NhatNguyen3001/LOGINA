import { expect, test } from '@playwright/test';
import { lockQ1, startStudy } from './flows';

test('F-09.3 Form B offers both decisions with the same visual weight and decline reaches completion', async ({ page }) => {
  await startStudy(page);
  await lockQ1(page);
  await expect(page.getByText('Phản hồi từ AI', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Thoát', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Thoát', exact: true }).click();
  await expect(page).toHaveURL(/\/study\/debrief$/);
  await page.getByRole('button', { name: /đã đọc phần giải thích/i }).click();
  const accept = page.getByRole('button', { name: /đồng ý cho phép/i });
  const decline = page.getByRole('button', { name: 'Tôi không đồng ý', exact: true });
  await expect(accept).toBeDisabled();
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await expect(accept).toBeEnabled();
  expect(await accept.getAttribute('class')).toBe(await decline.getAttribute('class'));
  expect((await accept.boundingBox())?.width).toBeCloseTo((await decline.boundingBox())!.width, 1);
  await decline.click();
  await expect(page).toHaveURL(/\/study\/complete$/);
  await expect(page.locator('.study-code')).toBeVisible();
});

test('F-09.4 a blocked synthetic session never renders a code', async ({ page }) => {
  await startStudy(page, 'blocked');
  await page.getByRole('button', { name: 'Thoát', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Thoát', exact: true }).click();
  await page.getByRole('button', { name: /đã đọc phần giải thích/i }).click();
  await expect(page).toHaveURL(/\/study\/complete$/);
  await expect(page.getByText('Dữ liệu của phiên này đã được rút theo yêu cầu.')).toBeVisible();
  await expect(page.locator('.study-code')).toHaveCount(0);
});
