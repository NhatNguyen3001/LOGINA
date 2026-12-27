import { expect, test } from '@playwright/test';
import { lockQ1, selectedQ1, startStudy } from './flows';

test('F-08.3 pause and resume keeps the selected answer and confidence', async ({ page }) => {
  await startStudy(page);
  const first = page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio').first();
  await first.locator('..').click();
  await page.getByRole('radio', { name: /2 Không chắc lắm/ }).locator('..').click();
  await page.getByRole('button', { name: 'Tạm dừng', exact: true }).click();
  await expect(page).toHaveURL(/\/study\/paused$/);
  await expect(page.locator('.study-code')).not.toBeEmpty();
  await page.reload();
  await page.getByRole('button', { name: /tiếp tục làm bài/i }).click();
  await expect(page).toHaveURL(/\/study\/task$/);
  await expect(first).toBeChecked();
  await expect(page.getByRole('radio', { name: /2 Không chắc lắm/ })).toBeChecked();
});

test('F-08.1 evaluation requires an intent or explicit confirmation to skip', async ({ page }) => {
  await startStudy(page);
  await lockQ1(page);
  await page.getByRole('radio', { name: /2 Không chắc lắm/ }).locator('..').click();
  await page.getByRole('button', { name: 'Gửi câu trả lời cuối cùng' }).click();
  await expect(page).toHaveURL(/\/study\/evaluation$/);
  await expect(page.getByRole('button', { name: 'Gửi', exact: true })).toBeDisabled();
  await expect(page.getByRole('textbox')).toHaveAttribute('maxlength', '1000');
  await page.getByRole('textbox').fill('a'.repeat(1005));
  await expect(page.getByRole('textbox')).toHaveValue('a'.repeat(1000));
  await page.getByRole('button', { name: 'Bỏ qua', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Bỏ qua khác với chọn Tôi không chắc');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Bỏ qua', exact: true }).click();
  await expect(page.getByText('Xếp 4 thẻ vào 4 ô')).toBeVisible();
});

test('F-08.5 an expired synthetic task follows the server to debrief', async ({ page }) => {
  await startStudy(page);
  await page.evaluate(() => {
    const key = 'logina.study.fake.happy';
    const state = JSON.parse(localStorage.getItem(key)!);
    state.session.expiresAt = new Date(Date.now() - 1000).toISOString();
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await expect(page).toHaveURL(/\/study\/debrief$/);
});

test('F-08.2 Vietnamese composition stays editable and prevents a transition until the text is committed', async ({ page }) => {
  await startStudy(page);
  await lockQ1(page);
  await page.getByRole('radio', { name: /2 Không chắc lắm/ }).locator('..').click();
  await page.getByRole('button', { name: 'Gửi câu trả lời cuối cùng' }).click();
  await expect(page).toHaveURL(/\/study\/evaluation$/);
  const input = page.getByRole('textbox');
  await page.getByRole('radio').first().locator('..').click();
  await input.focus();
  await input.dispatchEvent('compositionstart');
  await input.fill('gi');
  await expect(input).toBeEditable();
  const pause = page.getByRole('button', { name: 'Tạm dừng' });
  const send = page.getByRole('button', { name: 'Gửi', exact: true });
  // This synthetic composition does not end when the field is left, so a press must change nothing.
  await send.click();
  await pause.click();
  await expect(pause).toBeEnabled();
  await expect(page).toHaveURL(/\/study\/evaluation$/);
  await input.fill('giải thích');
  await input.dispatchEvent('compositionend');
  await expect(pause).toBeEnabled();
  await pause.click();
  await expect(page).toHaveURL(/\/study\/paused$/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('logina.study.fake.happy')!).evaluation?.value.explanation)).toBe('giải thích');
  await page.getByRole('button', { name: /tiếp tục làm bài/i }).click();
  await expect(input).toHaveValue('giải thích');
});

test('F-08.6 offline commit keeps the form and continues after reconnect', async ({ page, context }) => {
  await startStudy(page);
  await selectedQ1(page);
  await expect(page.getByRole('status').filter({ hasText: /^Đã lưu$/ })).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Chốt câu trả lời' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Chưa lưu được/ })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio').first()).toBeChecked();
  await context.setOffline(false);
  await expect(page.getByText('Phản hồi từ AI', { exact: true })).toBeVisible();
});

test('F-08.1 returning to an evaluation without a reload shows the last saved draft', async ({ page }) => {
  await startStudy(page);
  await lockQ1(page);
  await page.getByRole('radio', { name: /2 Không chắc lắm/ }).locator('..').click();
  await page.getByRole('button', { name: 'Gửi câu trả lời cuối cùng' }).click();
  await expect(page).toHaveURL(/\/study\/evaluation$/);
  await page.getByRole('radio').first().locator('..').click();
  await page.getByRole('textbox').fill('giải thích');
  await expect(page.getByText('Đã lưu', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Thoát' }).click();
  await page.getByRole('alertdialog').getByRole('link', { name: 'Về nghiên cứu này' }).click();
  await expect(page).toHaveURL(/\/study\/about$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/study\/evaluation$/);
  await expect(page.getByRole('radio').first()).toBeChecked();
  await expect(page.getByRole('textbox')).toHaveValue('giải thích');
});

test('F-08.2 the first press on Pause works and keeps the text while a Vietnamese word is still being typed', async ({ page, context }) => {
  await startStudy(page);
  await lockQ1(page);
  await page.getByRole('radio', { name: /2 Không chắc lắm/ }).locator('..').click();
  await page.getByRole('button', { name: 'Gửi câu trả lời cuối cùng' }).click();
  await expect(page).toHaveURL(/\/study\/evaluation$/);
  await page.getByRole('radio').first().locator('..').click();
  await page.getByRole('textbox').click();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'giải', selectionStart: 4, selectionEnd: 4 });
  const sent = page.waitForFunction(() => JSON.parse(localStorage.getItem('logina.study.fake.happy')!).evaluation?.value.explanation === 'giải');
  await page.getByRole('button', { name: 'Tạm dừng' }).click();
  await sent;
  await expect(page).toHaveURL(/\/study\/paused$/);
});
