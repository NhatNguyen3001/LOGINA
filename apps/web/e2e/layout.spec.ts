import { expect, test, type Locator, type Page } from '@playwright/test';
import { completeTask, consentShown, passConsent } from './helpers';

/** The rare student actions live behind the More button in the top bar. */
async function fromMore(page: Page, name: string) {
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name }).click();
}

const startTasks = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as student' }).click();
  await passConsent(page);
  await expect(page).toHaveURL(/\/Q1$/);
};

const answerQ1 = async (page: Page) => {
  await page.getByRole('radiogroup').nth(0).getByRole('radio').first().check({ force: true });
  await page.getByRole('radiogroup').nth(1).getByRole('radio').first().check({ force: true });
  await page.getByRole('button', { name: 'Continue →' }).click();
};

const dragBar = async (page: Page, slider: Locator) => {
  await slider.scrollIntoViewIfNeeded();
  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.2, y);
  await page.mouse.down();
  await expect(slider).toHaveAttribute('aria-valuenow', '20');
  await page.mouse.move(box.x + box.width * 0.5, y, { steps: 10 });
  await expect(slider).toHaveAttribute('aria-valuenow', '50');
  await page.mouse.move(box.x + box.width * 0.8, y + 120, { steps: 10 });
  await expect(slider).toHaveAttribute('aria-valuenow', '80');
  await page.mouse.move(box.x + box.width + 200, y, { steps: 5 });
  await expect(slider).toHaveAttribute('aria-valuenow', '100');
  await page.mouse.up();
  await page.mouse.move(box.x + box.width * 0.1, y, { steps: 5 });
  await expect(slider).toHaveAttribute('aria-valuenow', '100');
};

/** A page shorter than the window does not scroll, and its footer sits on the bottom edge. */
const expectAtBottom = async (page: Page, footer: Locator) => {
  await expect(footer).toBeVisible();
  const box = (await footer.boundingBox())!;
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    client: document.documentElement.clientHeight,
  }));
  expect(scroll).toBe(client);
  expect(client - (box.y + box.height)).toBeLessThanOrEqual(24);
};

const openTeacher = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as teacher' }).click();
  await expect(page).toHaveURL(/\/t\/lessons/);
  await expect(page.getByRole('link', { name: /Lesson 8/ }).first()).toBeVisible();
};

test('the first-answer bar follows a drag, past the end of the bar too', async ({ page }) => {
  await startTasks(page);
  await answerQ1(page);
  await dragBar(page, page.getByRole('slider'));
});

test('the final-answer bar drags, and a changed answer says Revise', async ({ page }) => {
  await startTasks(page);
  await answerQ1(page);
  await page.getByRole('slider').focus();
  await page.keyboard.press('End');
  await page.getByRole('button', { name: 'Lock in answer' }).click();
  await expect(page.getByText('This will be recorded as Keep.')).toBeVisible();
  await dragBar(page, page.getByRole('slider'));
  await page.getByRole('radio').nth(1).check({ force: true });
  await expect(page.getByText('This will be recorded as Revise.')).toBeVisible();
  await page.getByRole('button', { name: 'Back to your first answer' }).click();
  await expect(page.getByText('This will be recorded as Keep.')).toBeVisible();
});

test('Q2 cards reorder by drag and by the buttons', async ({ page }) => {
  await startTasks(page);
  await completeTask(page, 'Q1');
  await expect(page).toHaveURL(/\/Q2$/);
  const rows = page.locator('li.rank');
  await expect(rows).toHaveCount(4);
  // A card with a lesson line is a turnable .fl-flip card; one without is a plain .rank-card.
  const lastCard = await rows.nth(3).locator('.rank-card > span, .fl-front > .fl-text').first().innerText();
  // The step slides in over 180ms; positions are compared only once it has stopped moving.
  await page.waitForFunction(() => [...document.querySelectorAll('.step-in')].every((step) => step.getAnimations().every((a) => a.playState !== 'running')));

  const last = (await rows.nth(3).boundingBox())!;
  const first = (await rows.nth(0).boundingBox())!;
  await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
  await page.mouse.down();
  const bottomRank = (await rows.nth(3).locator('.k').boundingBox())!;
  await page.mouse.move(last.x + last.width / 2, first.y, { steps: 20 });
  // Only the card moves: the rank numbers stay where they are during the drag.
  expect((await rows.nth(3).locator('.k').boundingBox())!.y).toBe(bottomRank.y);
  await expect(rows.nth(3).locator('.k')).toHaveText('4');
  await page.mouse.up();
  await expect(rows.nth(0)).toContainText(lastCard);

  // dnd-kit swallows a click that lands just after a drop; no person is that quick.
  await page.waitForTimeout(200);
  await rows.nth(0).getByRole('button', { name: /down$/ }).click();
  await expect(rows.nth(1)).toContainText(lastCard);
});

test('the student footer stays at the bottom on a short page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await startTasks(page);
  await completeTask(page, 'Q1');
  await expect(page).toHaveURL(/\/Q2$/);
  await expectAtBottom(page, page.locator('.legal-foot'));
});

test('the consent footer stays at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1600 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as student' }).click();
  test.skip(!(await consentShown(page)), 'Research is off, so there is no consent screen.');
  await expect(page.getByRole('heading', { name: 'Taking part in research' })).toBeVisible();
  await expectAtBottom(page, page.locator('.legal-foot'));
});

test('the teacher footer stays at the bottom with no extra height', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openTeacher(page);
  await expectAtBottom(page, page.locator('.legal-foot'));
});

test('one task has the footer at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1400 });
  const lessons = page.waitForResponse((response) => response.url().endsWith('/api/v1/lessons'));
  await openTeacher(page);
  const lessonId = ((await (await lessons).json()) as { lessons: { id: string }[] }).lessons[0]!.id;
  await page.goto(`/t/lessons/${lessonId}/tasks/Q1`);
  await expect(page.locator('.task-main')).toBeVisible();
  await expectAtBottom(page, page.locator('.legal-foot'));
});

const dragOnto = async (page: Page, from: Locator, to: Locator) => {
  // A drop target below the fold is scrolled to first, as a person would.
  await to.scrollIntoViewIfNeeded();
  const start = (await from.boundingBox())!;
  const end = (await to.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 20 });
  await page.mouse.up();
};

test('Q4 cards drag into blanks, between blanks and back to the pile, and tapping still works', async ({ page }) => {
  await startTasks(page);
  for (const slot of ['Q1', 'Q2', 'Q3']) await completeTask(page, slot);
  await expect(page).toHaveURL(/\/Q4$/);
  const pile = page.locator('.card-bank');
  const blanks = page.locator('.blank');
  const first = pile.locator('.word-card').first();
  const text = await first.innerText();

  await dragOnto(page, first, blanks.nth(0));
  await expect(blanks.nth(0)).toHaveText(text);
  await expect(pile).not.toContainText(text);

  await dragOnto(page, blanks.nth(0), blanks.nth(1));
  await expect(blanks.nth(1)).toHaveText(text);
  await expect(blanks.nth(0)).not.toHaveText(text);

  await dragOnto(page, blanks.nth(1), pile);
  await expect(pile).toContainText(text);
  await expect(blanks.nth(1)).not.toHaveText(text);

  // dnd-kit swallows a click that lands just after a drop; no person is that quick.
  await page.waitForTimeout(200);
  await pile.locator('.word-card').first().click();
  await blanks.nth(2).click();
  await expect(blanks.nth(2)).toHaveClass(/full/);
});

test('a finished student starts a new run, keeps the old one, and can always go home', async ({ page }) => {
  await startTasks(page);
  for (const slot of ['Q1', 'Q2', 'Q3', 'Q4', 'Q5']) await completeTask(page, slot);
  await expect(page).toHaveURL(/results/);
  await expect(page.getByText('PARTICIPANT CODE')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 1400 });
  await expectAtBottom(page, page.locator('.legal-foot'));
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { name: /LOGINA helps teachers/ })).toBeVisible();
  await page.getByRole('button', { name: 'Try as student' }).click();
  await expect(page).toHaveURL(/\/Q1$/);
  await expect(page.getByRole('button', { name: 'Continue →' })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 1400 });
  await fromMore(page, 'My runs');
  await expect(page.getByRole('link', { name: /Run 1/ })).toBeVisible();
  await expectAtBottom(page, page.locator('.legal-foot'));
  await page.getByRole('link', { name: /Run 1/ }).click();
  await expect(page).toHaveURL(/_run1\/results/);
  await expect(page.getByRole('cell', { name: 'Q5', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start a new run' })).toHaveCount(0);
});

test('the first bar starts at 50, the final bar at the first confidence, and starting the run again goes back to Q1', async ({ page }) => {
  await startTasks(page);
  await completeTask(page, 'Q1');
  await expect(page).toHaveURL(/\/Q2$/);
  await page.getByRole('button', { name: 'Continue →' }).click();
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuenow', '50');
  await page.getByRole('slider').press('PageUp');
  await page.getByRole('button', { name: 'Lock in answer' }).click();
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuenow', '60');
  await expect(page.locator('.knob')).toHaveCount(1);

  await fromMore(page, 'Start this run again');
  const popup = page.getByRole('alertdialog', { name: 'Start over?' });
  await expect(popup).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await fromMore(page, 'Start this run again');
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page).toHaveURL(/\/Q2$/);
  await fromMore(page, 'Start this run again');
  await popup.getByRole('button', { name: 'Yes, start over' }).click();
  await expect(page).toHaveURL(/\/Q1$/);
  await expect(page.getByRole('button', { name: 'Continue →' })).toBeDisabled();
});

test('one top bar on every width: the More menu holds the rare actions', async ({ page }) => {
  await startTasks(page);
  const bar = page.locator('header.sb-top');
  const barHeight = () => bar.evaluate((header) => header.getBoundingClientRect().height);
  await expect(page.locator('aside')).toHaveCount(0);
  await expect(bar.getByRole('button', { name: 'More' })).toBeVisible();
  await expect(bar.getByRole('group', { name: 'Language' })).toBeVisible();
  expect(await barHeight()).toBeLessThanOrEqual(60);
  await expect(page).toHaveTitle('LOGINA');

  await page.setViewportSize({ width: 375, height: 760 });
  await expect(bar.getByRole('group', { name: 'Language' })).toHaveCount(0);
  expect(await barHeight()).toBeLessThanOrEqual(60);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await bar.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menuitem', { name: 'Start this run again' })).toBeVisible();
  await expect(page.getByRole('menuitemradio', { name: 'Tiếng Việt' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: 'Start this run again' })).toHaveCount(0);
});

test('the Continue bar stays in view on a long page and says why it waits', async ({ page }) => {
  await startTasks(page);
  await expect(page.getByText('Choose a statement to continue.')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Continue →' })).toBeInViewport();
});

test('progress shows only what was submitted, even when a task is opened by URL', async ({ page }) => {
  await startTasks(page);
  await page.goto(page.url().replace(/Q1$/, 'Q3'));
  await expect(page.getByRole('button', { name: 'Continue →' })).toBeVisible();
  await expect(page.locator('.sb-mini > li.done')).toHaveCount(0);
});

test('the teacher has the same top bar as the student, at every width', async ({ page }) => {
  await openTeacher(page);
  const bar = page.locator('header.sb-top');
  const barHeight = () => bar.evaluate((header) => header.getBoundingClientRect().height);
  await expect(page.locator('aside')).toHaveCount(0);
  await page.goto('/t/lessons/new');
  await expect(bar.locator('.sb-mini > li')).toHaveCount(3);
  await expect(bar.locator('.sb-mini > li.on')).toContainText('Add material');
  for (const width of [1366, 1024, 375, 320]) {
    await page.setViewportSize({ width, height: 760 });
    expect(await barHeight()).toBeLessThanOrEqual(60);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await expect(bar.getByRole('button', { name: 'Explore the demo' })).toBeInViewport({ ratio: 1 });
    await expect(bar.getByRole('button', { name: 'More' })).toBeInViewport({ ratio: 1 });
  }
  await bar.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menuitem', { name: /Open student view/ })).toBeVisible();
  await expect(page.getByRole('menuitemradio', { name: 'Tiếng Việt' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Lesson sets' }).click();
  await expect(page).toHaveURL(/\/t\/lessons$/);
});

test('the tab has the logo', async ({ page, request }) => {
  await page.goto('/');
  for (const href of await page.locator('link[rel="icon"]').evaluateAll((links) => links.map((l) => l.getAttribute('href')!))) {
    expect((await request.get(href)).status()).toBe(200);
  }
  await expect(page.locator('link[rel="icon"]')).toHaveCount(2);
});
