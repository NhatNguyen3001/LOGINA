import { expect, test, type Page } from '@playwright/test';

async function openTask(page: Page, skips: number) {
  await page.goto('/study/_gallery');
  await page.evaluate(async ({ source, skips }) => {
    const { createFakeStudyApi } = await import(source) as typeof import('../../src/features/study/api/fake');
    const api = createFakeStudyApi('happy', localStorage);
    const info = await api.getInformation();
    const { formA } = await api.getForms();
    const { session } = await api.createSession({
      studyId: info.studyId, studyVersion: info.studyVersion, informationVersion: info.informationVersion,
      eligibility: { isAdult: true, isUniversityStudent: true },
      consent: { decision: 'ACCEPTED', consentVersion: formA.version, acknowledgements: Object.fromEntries(formA.statements.map(({ id }) => [id, true])) },
    }, crypto.randomUUID());
    let state = (await api.start({ baseVersion: session.stateVersion, codeSavedConfirmed: true }, crypto.randomUUID())).session;
    for (let index = 0; index < skips; index++) {
      state = (await api.skip({
        attemptId: state.currentAttemptId!, baseVersion: state.stateVersion, pendingEvents: [],
        actionTime: { clockSegmentId: crypto.randomUUID(), sequenceEpochId: crypto.randomUUID(), clientTimestamp: new Date().toISOString(), elapsedMs: 1, lastAllocatedSequence: 0 },
      }, crypto.randomUUID())).session;
    }
  }, { source: '/src/features/study/api/fake/index.ts', skips });
  await page.goto('/study/task');
}

test('F-05.3 F-07.2 releasing a Q4 card outside all drop targets does not place it', async ({ page }) => {
  await openTask(page, 1);
  const card = page.locator('.study-bank .study-drag-card').first();
  await card.scrollIntoViewIfNeeded();
  const from = (await card.boundingBox())!;
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 12, y);
  await expect.poll(() => card.evaluate((element) => element.style.transform)).not.toBe('');
  await page.mouse.move(5, y);
  await page.mouse.up();
  await expect(page.locator('.study-slot .study-drag-card')).toHaveCount(0);
  await expect(card).toBeVisible();
});

test('F-05.5 Q5 requires a nonblank value in every field', async ({ page }) => {
  await openTask(page, 2);
  const fields = page.getByRole('textbox');
  await expect(fields).toHaveCount(2);
  await page.getByRole('radio', { name: /2 Không chắc lắm/ }).locator('..').click();
  const lock = page.getByRole('button', { name: 'Chốt câu trả lời' });
  await expect(lock).toBeDisabled();
  await fields.first().fill('Thành Mẫu');
  await fields.last().fill('   ');
  await expect(lock).toBeDisabled();
  await fields.last().fill('Ví dụ');
  await expect(lock).toBeEnabled();
});

test('F-05.6 dragging a card by touch at 390 px places it in an empty slot', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 850 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await openTask(page, 1);
  const card = page.locator('.study-bank .study-drag-card').first();
  const label = await card.innerText();
  const target = page.locator('.study-drop').last();
  await card.scrollIntoViewIfNeeded();
  const from = (await card.boundingBox())!;
  const to = (await target.boundingBox())!;
  const cdp = await context.newCDPSession(page);
  const point = (x: number, y: number) => [{ x, y }];
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(x, y) });
  await expect.poll(async () => await card.evaluate((element) => (element as HTMLElement).style.transform)).not.toBe('');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(to.x + to.width / 2, to.y + to.height / 2) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(target).toContainText(label);
  await context.close();
});

test('F-05.3 a filled Q4 slot keeps its size while another card is picked, and accepts that card', async ({ page }) => {
  await openTask(page, 1);
  const slot = page.locator('.study-slot').first();
  const bank = page.locator('.study-bank .study-drag-card');
  await bank.first().click();
  await slot.locator('.study-slot-target').click();
  await expect(slot.locator('.study-drag-card')).toHaveCount(1);
  const before = (await slot.boundingBox())!;
  const text = (await slot.innerText()).trim();
  const next = (await bank.first().innerText()).trim();
  await bank.first().click();
  await expect(slot.locator('.study-slot-target')).toBeEnabled();
  expect((await slot.boundingBox())!.height).toBeCloseTo(before.height, 0);
  expect((await slot.innerText()).trim()).toBe(text);
  await slot.locator('.study-slot-target').click();
  await expect(slot.locator('.study-drag-card')).toHaveText(next);
});

test('F-05.5 the first press on Lock works while the last Q5 word is still being typed', async ({ page, context }) => {
  await openTask(page, 2);
  const fields = page.getByRole('textbox');
  await page.getByRole('radio', { name: /2 Không chắc lắm/ }).locator('..').click();
  await fields.first().fill('Thành Mẫu');
  await fields.last().click();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'dụ', selectionStart: 2, selectionEnd: 2 });
  await page.getByRole('button', { name: 'Chốt câu trả lời' }).click();
  // The fake API gives no feedback on this last question, so locking it ends the task.
  await expect(page).toHaveURL(/\/study\/debrief$/);
});

test('F-05.6 nothing moves sideways when a dialog opens on a long page', async ({ page }) => {
  await openTask(page, 1);
  const heading = page.locator('.study-question');
  const before = (await heading.boundingBox())!.x;
  await page.getByRole('button', { name: 'Bỏ qua câu này' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  expect((await heading.boundingBox())!.x).toBe(before);
});

test('F-10.4 focus follows a Q4 card into its slot and back', async ({ page }) => {
  await openTask(page, 1);
  const card = page.locator('.study-bank .study-drag-card').first();
  const label = (await card.innerText()).trim();
  await card.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('.study-slot .study-drag-card')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('.study-bank .study-drag-card', { hasText: label })).toBeFocused();
});
