import { expect, type Page } from '@playwright/test';

export async function reachConsent(page: Page, scenario?: string) {
  await page.goto(scenario ? '/study?scenario=' + scenario : '/study');
  const answers = page.getByRole('radio', { name: 'Có', exact: true });
  await answers.nth(0).check();
  await answers.nth(1).check();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(page).toHaveURL(/\/study\/consent$/);
}

export async function acceptForm(page: Page) {
  const boxes = page.getByRole('checkbox');
  await expect(boxes.first()).toBeVisible();
  for (const box of await boxes.all()) await box.check();
  await page.getByRole('button', { name: 'Tôi đồng ý tham gia' }).click();
  await expect(page).toHaveURL(/\/study\/instructions$/);
}

export async function startStudy(page: Page, scenario?: string) {
  await reachConsent(page, scenario);
  await acceptForm(page);
  await page.getByRole('checkbox', { name: /lưu mã/ }).check();
  await page.getByRole('button', { name: 'Bắt đầu' }).click();
  await expect(page).toHaveURL(/\/study\/task$/);
}

export async function selectedQ1(page: Page) {
  const answer = page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio').first();
  await answer.locator('..').click();
  await page.getByRole('radio', { name: /2 Không chắc lắm/ }).locator('..').click();
}

export async function lockQ1(page: Page) {
  await selectedQ1(page);
  await page.getByRole('button', { name: 'Chốt câu trả lời' }).click();
}
