import { expect, test, type Page } from '@playwright/test';
import { acceptForm, reachConsent, startStudy } from './flows';

async function answer(page: Page) {
  const options = page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio');
  if (await options.count()) await options.first().locator('..').click();
  for (const input of await page.getByRole('textbox').all()) await input.fill('Mẫu');
  const slots = page.locator('.study-slot');
  for (const slot of await slots.all()) {
    if (await slot.locator('.study-drag-card').count()) continue;
    await page.locator('.study-bank .study-drag-card').first().click();
    await slot.locator('.study-slot-target').click();
  }
  await page.getByRole('group', { name: /Bạn chắc chắn/ }).getByRole('radio').first().locator('..').click();
}

async function finishDebrief(page: Page, accepted: boolean) {
  await expect(page).toHaveURL(/\/study\/debrief$/);
  await page.getByRole('button', { name: /đã đọc phần giải thích/i }).click();
  await expect(page).toHaveURL(/\/study\/final-consent$/);
  if (accepted) {
    for (const box of await page.getByRole('checkbox').all()) await box.check();
    await page.getByRole('button', { name: /đồng ý cho phép/i }).click();
  } else {
    await page.getByRole('button', { name: 'Tôi không đồng ý', exact: true }).click();
  }
  await expect(page).toHaveURL(/\/study\/complete$/);
  await expect(page.locator('.study-code')).toBeVisible();
}

test('F-10.1 completes the full participant journey and accepts Form B', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await startStudy(page);
  const nextAction = page.getByRole('button', { name: /Chốt câu trả lời|Gửi câu trả lời cuối cùng|^Gửi$/ });
  const debrief = page.getByRole('button', { name: /đã đọc phần giải thích/i });
  await expect(nextAction).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('participant-task.png'), fullPage: true });
  for (let steps = 0; steps < 80; steps++) {
    await expect(nextAction.or(debrief)).toBeVisible();
    if (await debrief.isVisible()) break;
    const current = page.url();
    const oldHeading = await page.getByRole('heading', { level: 1 }).textContent();
    const oldAction = await nextAction.textContent();
    if (current.endsWith('/evaluation')) {
      await page.getByRole('radio').first().locator('..').click();
    } else await answer(page);
    await nextAction.click();
    await expect.poll(async () => {
      if (await debrief.isVisible()) return true;
      if (!(await nextAction.count())) return false;
      const heading = page.getByRole('heading', { level: 1 });
      // The page can change between the check and the read. Reading text would then wait for the old button until the poll times out.
      const text = (part: typeof heading) => part.textContent({ timeout: 250 }).catch(() => null);
      return page.url() !== current || await text(nextAction) !== oldAction
        || (await heading.count() === 1 && await text(heading) !== oldHeading);
    }).toBeTruthy();
  }
  await page.screenshot({ path: testInfo.outputPath('participant-debrief.png'), fullPage: true });
  await finishDebrief(page, true);
  await page.screenshot({ path: testInfo.outputPath('participant-complete.png'), fullPage: true });
});

test('F-10.1 exit from instructions reaches completion in the same browser', async ({ page }) => {
  await reachConsent(page);
  await acceptForm(page);
  await page.getByRole('button', { name: 'Thoát', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Thoát', exact: true }).click();
  await expect(page).toHaveURL(/\/study\/complete$/);
  await expect(page.locator('.study-code')).toBeVisible();
  await page.reload();
  await expect(page.locator('.study-code')).toBeVisible();
});

test('F-10.1 exit from task, reload debrief and Form B, then decline', async ({ page }) => {
  await startStudy(page);
  await page.getByRole('button', { name: 'Thoát', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Thoát', exact: true }).click();
  await expect(page).toHaveURL(/\/study\/debrief$/);
  await page.reload();
  await page.getByRole('button', { name: /đã đọc phần giải thích/i }).click();
  await expect(page).toHaveURL(/\/study\/final-consent$/);
  await page.reload();
  await page.getByRole('button', { name: 'Tôi không đồng ý', exact: true }).click();
  await expect(page).toHaveURL(/\/study\/complete$/);
  await expect(page.locator('.study-code')).toBeVisible();
});

test('F-10.1 pause, reload, resume, and reload the current question', async ({ page }) => {
  await startStudy(page);
  const heading = page.getByRole('heading', { level: 1 });
  await expect(page.getByRole('button', { name: 'Chốt câu trả lời' })).toBeVisible();
  const prompt = await heading.textContent();
  await page.getByRole('button', { name: 'Tạm dừng', exact: true }).click();
  await expect(page).toHaveURL(/\/study\/paused$/);
  await page.reload();
  await expect(page.locator('.study-code')).toBeVisible();
  await page.getByRole('button', { name: /tiếp tục làm bài/i }).click();
  await expect(heading).toHaveText(prompt!);
  await page.reload();
  await expect(heading).toHaveText(prompt!);
});

test('F-10.1 another tab cannot edit the participant task', async ({ page, context }) => {
  await startStudy(page);
  await expect(page.getByRole('button', { name: 'Chốt câu trả lời' })).toBeVisible();
  const other = await context.newPage();
  await other.goto('/study/task');
  await expect(other.getByRole('heading', { name: /đang mở ở một thẻ khác/ })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Chốt câu trả lời' })).toHaveCount(0);
});

test('F-10.1 an explicit skip advances without requiring an answer', async ({ page }) => {
  await startStudy(page);
  const before = await page.getByRole('heading', { level: 1 }).textContent();
  await page.getByRole('button', { name: 'Bỏ qua câu này' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Bỏ qua câu này' }).click();
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(before!);
});
