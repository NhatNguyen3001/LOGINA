import { expect, test } from '@playwright/test';
import { acceptForm, reachConsent } from './flows';

test('F-10.5 task controls become interactive within three seconds under CPU 4x and Fast 3G', async ({ page, context }) => {
  await reachConsent(page);
  await acceptForm(page);
  await page.getByRole('checkbox', { name: /lưu mã/ }).check();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8 });
  const start = performance.now();
  await page.getByRole('button', { name: 'Bắt đầu' }).click();
  const answer = page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio').first();
  await expect(answer).toBeEnabled({ timeout: 3000 });
  await answer.locator('..').click({ timeout: 3000 });
  await expect(answer).toBeChecked();
  const elapsed = Math.round(performance.now() - start);
  test.info().annotations.push({ type: 'task-ready-ms', description: String(elapsed) });
  expect(elapsed).toBeLessThan(3000);
});
