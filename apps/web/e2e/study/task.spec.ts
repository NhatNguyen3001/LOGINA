import { expect, test, type Page } from '@playwright/test';
import { selectedQ1, startStudy } from './flows';

async function start(page: Page) {
  await page.goto('/study');
  await page.getByRole('radio', { name: 'Có', exact: true }).first().check();
  await page.getByRole('radio', { name: 'Có', exact: true }).last().check();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(page.getByRole('checkbox').first()).toBeVisible();
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await page.getByRole('button', { name: 'Tôi đồng ý tham gia' }).click();
  await page.getByRole('checkbox', { name: /lưu mã/ }).check();
  await page.getByRole('button', { name: 'Bắt đầu' }).click();
}

test('F-04.1 F-04.2 F-04.3 F-04.7 uses received options and restores a confirmed draft', async ({ page }) => {
  await start(page);
  const options = page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio');
  await expect(options).toHaveCount(3);
  const values = await options.evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).value));
  expect(new Set(values).size).toBe(3);
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByRole('columnheader')).not.toHaveCount(0);
  const lock = page.getByRole('button', { name: 'Chốt câu trả lời' });
  await expect(lock).toBeDisabled();
  await options.first().locator('..').click();
  await expect(lock).toBeDisabled();
  await page.getByRole('radio', { name: /2 Không chắc lắm/ }).locator('..').click();
  await expect(lock).toBeEnabled();
  await expect(page.getByRole('status').filter({ hasText: /^Đã lưu$/ })).toBeVisible();
  await page.reload();
  await expect(options.first()).toBeChecked();
  await expect(page.getByRole('radio', { name: /2 Không chắc lắm/ })).toBeChecked();
});

test('F-04.6 a second tab cannot edit an active study task', async ({ page, context }) => {
  await start(page);
  await expect(page.getByRole('button', { name: 'Chốt câu trả lời' })).toBeVisible();
  const second = await context.newPage();
  await second.goto('/study/task');
  await expect(second.getByRole('heading', { name: /đang mở ở một thẻ khác/ })).toBeVisible();
  await expect(second.getByRole('radio')).toHaveCount(0);
  await second.getByRole('button', { name: 'Dùng thẻ này' }).click();
  await expect(second.getByRole('radio')).toHaveCount(0);
  await page.close();
  await expect(second.getByRole('button', { name: 'Chốt câu trả lời' })).toBeVisible();
});

test('F-04.8 keyboard input selects the answer and confidence before committing', async ({ page }) => {
  await start(page);
  const pick = page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio').first();
  await pick.focus();
  await page.keyboard.press('Space');
  await expect(pick).toBeChecked();
  const confidence = page.getByRole('radio', { name: /2 Không chắc lắm/ });
  await confidence.focus();
  await page.keyboard.press('Space');
  await expect(confidence).toBeChecked();
  const commit = page.getByRole('button', { name: 'Chốt câu trả lời' });
  await commit.focus();
  await page.keyboard.press('Enter');
  await expect(commit).toBeHidden();
});

test('F-05.4 returning to a question without a reload shows the last saved draft', async ({ page }) => {
  await startStudy(page);
  await selectedQ1(page);
  await expect(page.getByText('Đã lưu', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Thoát' }).click();
  await page.getByRole('alertdialog').getByRole('link', { name: 'Về nghiên cứu này' }).click();
  await expect(page).toHaveURL(/\/study\/about$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/study\/task$/);
  await expect(page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio').first()).toBeChecked();
  await expect(page.getByRole('radio', { name: /2 Không chắc lắm/ })).toBeChecked();
});
