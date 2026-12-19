import { expect, test } from '@playwright/test';
import { lockQ1, startStudy } from './flows';

test('F-06.3 F-06.4 keeps the locked answer, clears confidence and restores the same feedback', async ({ page }) => {
  await startStudy(page);
  await expect(page.getByText('Phản hồi từ AI', { exact: true })).toHaveCount(0);
  await lockQ1(page);
  const feedback = page.locator('.study-feedback');
  await expect(feedback).toBeVisible();
  const text = await feedback.textContent();
  await expect(page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio').first()).toBeChecked();
  await expect(page.getByRole('radio', { name: /2 Không chắc lắm/ })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Gửi câu trả lời cuối cùng' })).toBeDisabled();
  await page.reload();
  await expect(feedback).toHaveText(text!);
  expect(await feedback.getAttribute('class')).toBe('study-feedback');
});

test('F-06.2 and F-06.6 only offer the skip on repeated delivery failure', async ({ page }) => {
  await startStudy(page, 'challenge-fails');
  await lockQ1(page);
  const retry = page.getByRole('button', { name: 'Thử lại', exact: true });
  const skip = page.getByRole('button', { name: 'Bỏ qua câu này' });
  await expect(retry).toBeVisible();
  await expect(skip).toHaveCount(0);
  await retry.click();
  await expect(retry).toBeVisible();
  await expect(skip).toHaveCount(0);
  await retry.click();
  await expect(skip).toBeVisible();
  await skip.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Bỏ qua câu này' }).click();
  await expect(page.getByText('Xếp 4 thẻ vào 4 ô')).toBeVisible();
});

for (const phase of ['initial', 'reconsideration']) {
  test('F-06.6 confirms skip from ' + phase, async ({ page }) => {
    await startStudy(page);
    if (phase === 'reconsideration') {
      await lockQ1(page);
      await expect(page.getByText('Phản hồi từ AI', { exact: true })).toBeVisible();
    }
    await page.getByRole('button', { name: 'Bỏ qua câu này' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Bỏ qua câu này' }).click();
    await expect(page.getByText('Xếp 4 thẻ vào 4 ô')).toBeVisible();
  });
}
