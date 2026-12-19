import { expect, test, type Page } from '@playwright/test';
import { selectedQ1, startStudy } from './flows';

async function readMeta(page: Page) {
  return page.evaluate(() => new Promise<{ nextSeq: number; sequenceEpochId: string; ordinals: Record<string, number> } | null>((resolve, reject) => {
    const request = indexedDB.open('logina-study', 1);
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onerror = () => resolve(null);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('meta');
      const all = transaction.objectStore('meta').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => resolve(all.result[0] ?? null);
      transaction.oncomplete = () => db.close();
    };
  }));
}

test('F-07.4 F-07.5 the mounted task allocates once and reload restores without new actions', async ({ page }) => {
  await startStudy(page);
  await expect.poll(async () => (await readMeta(page))?.nextSeq).toBe(2);
  await selectedQ1(page);
  await expect(page.getByRole('status').filter({ hasText: /^Đã lưu$/ })).toBeVisible();
  const before = await readMeta(page);
  expect(before?.nextSeq).toBe(4);
  await page.reload();
  await expect(page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio').first()).toBeChecked();
  await expect.poll(async () => await readMeta(page)).toEqual(before);
});
