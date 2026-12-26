import { expect, test, type Page } from '@playwright/test';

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
  const total = await boxes.count();
  for (let index = 0; index < total; index++) await boxes.nth(index).check();
  await page.getByRole('button', { name: 'Tôi đồng ý tham gia' }).click();
  await expect(page).toHaveURL(/\/study\/instructions$/);
}

test('F-03.1 F-03.3 F-03.4 F-03.5 F-03.6 restores the instructions and code and gates consent and start', async ({ page, context }) => {
  await reachConsent(page);
  await expect(page.getByRole('button', { name: 'Tôi đồng ý tham gia' })).toBeDisabled();
  await acceptForm(page);
  const code = await page.locator('.study-code').textContent();
  expect(code).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]$/);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Sao chép' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã sao chép mã' })).toBeAttached();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
  await expect(page.getByRole('button', { name: 'Bắt đầu' })).toBeDisabled();
  await page.reload();
  await expect(page.locator('.study-code')).toHaveText(code!);
  await page.goto('/study');
  await expect(page).toHaveURL(/\/study\/instructions$/);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Bắt đầu' }).click();
  await expect(page).toHaveURL(/\/study\/task$/);
});

test('F-03.2 ineligible result leaves no synthetic session', async ({ page }) => {
  await page.goto('/study');
  await page.getByRole('radio', { name: 'Không', exact: true }).first().check();
  await page.getByRole('radio', { name: 'Có', exact: true }).last().check();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(page.getByRole('heading', { name: 'Cảm ơn bạn đã quan tâm' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('logina.study.fake.happy'))).toBeNull();
});

test('F-03.7 a closed study hides eligibility', async ({ page }) => {
  await page.goto('/study?scenario=closed');
  await expect(page.getByRole('heading', { name: 'Nghiên cứu hiện không nhận thêm người tham gia' })).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);
});

test('F-03.8 direct consent navigation without answers returns to landing', async ({ page }) => {
  await page.goto('/study/consent');
  await expect(page).toHaveURL(/\/study$/);
  await expect(page.getByRole('radio')).toHaveCount(4);
});
test('F-02.4 F-03.1 an in-place Start conflict announces recovery and the participant can retry', async ({ page }) => {
  await reachConsent(page, 'conflict');
  await acceptForm(page);
  await page.getByRole('checkbox', { name: /lưu mã/ }).check();
  const start = page.getByRole('button', { name: 'Bắt đầu' });
  await start.click();
  await expect(page.getByRole('status').filter({ hasText: 'Trang đã được cập nhật theo trạng thái mới nhất.' })).toBeVisible();
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page).toHaveURL(/\/study\/task$/);
});
