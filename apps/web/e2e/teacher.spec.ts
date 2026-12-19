import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, expectNoSideScroll } from './helpers';

const openDemoMenu = async (page: Page) => page.getByRole('button', { name: 'Explore the demo' }).click();

test('a new teacher sees the ready Lesson 8 set', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as teacher' }).click();
  await expect(page).toHaveURL(/\/t\/lessons/);
  await expect(page.getByRole('link', { name: /Lesson 8/ }).first()).toBeVisible();
  await expectAccessible(page, 'teacher home');
  await expectNoSideScroll(page);
});

test('the full teacher path, from the sample to tracking', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/t/lessons/new');
  await page.getByRole('button', { name: 'Use the sample lesson' }).click();
  await page.getByLabel('Lesson title').fill('Labor and Employment');
  await expectAccessible(page, 'Add material');
  await page.getByRole('button', { name: 'Read my material' }).click();

  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/check$/);
  await expect(page.getByRole('heading', { name: 'Check your material' })).toBeVisible();
  await expectAccessible(page, 'Check material');
  await expectNoSideScroll(page);
  const approveMaterial = page.getByRole('button', { name: 'Approve the material' });
  await expect(approveMaterial).toBeDisabled();
  const accept = page.getByRole('button', { name: 'Accept suggestion' });
  for (let left = await accept.count(); left > 0; left -= 1) {
    await accept.first().click();
    await expect(accept).toHaveCount(left - 1);
  }
  await expect(page.getByText('All found in your material')).toBeVisible();
  await expectAccessible(page, 'Check material, decided');
  await approveMaterial.click();

  await expect(page).toHaveURL(/\/tasks$/);
  const row = (slot: string) => page.locator('.task-table tbody tr').filter({ hasText: new RegExp(`^${slot}`) });
  await expect(row('Q4').getByText('Needs your choice')).toBeVisible({ timeout: 60_000 });
  await expect(row('Q1').getByText('1 thing to look at')).toBeVisible({ timeout: 60_000 });
  await expectAccessible(page, 'Tasks');
  await page.getByRole('button', { name: 'Rewrite Q4' }).click();
  await expect(row('Q4').getByText('1 thing to fix')).toBeVisible({ timeout: 60_000 });

  // Q1: change the statement LOGINA pointed at, keep the warning that is left, approve.
  await page.getByRole('link', { name: 'Open Q1' }).click();
  await expect(page.getByRole('heading', { name: 'Q1, Statement and evidence' })).toBeVisible();
  await expectAccessible(page, 'one task');
  await page.getByRole('button', { name: 'Edit statement D', exact: true }).click();
  await page.locator('#edit-A4').fill('The share of workers in services decreased, giving way to industry and construction.');
  await page.getByRole('button', { name: 'Save and recheck' }).click();
  await expect(page.locator('.items .m', { hasText: 'The share of workers in services decreased' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Keep it as it is' }).click({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Approve Q1' }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(row('Q1').getByText('Approved by you')).toBeVisible();

  // Q4: the question that gives the answer away is one click from the side panel.
  await page.getByRole('link', { name: 'Open Q4' }).click();
  await page.getByRole('complementary', { name: 'Approve Q4' }).getByRole('button', { name: 'Edit Prompt 2' }).click();
  await expect(page.locator('#prompt-TN2')).toBeFocused();
  await expect(page.locator('#prompt-TN2')).toBeInViewport();
  await page.locator('#prompt-TN2').fill('What else would you need to know before saying that agriculture is weaker?');
  await page.getByRole('button', { name: 'Save and recheck' }).click();
  await expect(page.getByText('Nothing to fix.')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('link', { name: 'Tasks', exact: true }).click();

  const assign = page.getByRole('button', { name: 'Assign to class' });
  await expect(assign).toBeDisabled();
  await page.getByRole('button', { name: 'Approve the 4 with no problems' }).click();
  await expect(page.getByText('5 of 5 approved')).toBeVisible({ timeout: 30_000 });
  await expectAccessible(page, 'Tasks, ready to assign');
  await assign.click();

  await expect(page).toHaveURL(/\/t\/assignments\//);
  await expect(page.getByRole('heading', { name: 'Class results', level: 1 })).toBeVisible();
  await expect(page.getByText('No student has started yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Explore the demo' }).click();
  await page.getByRole('button', { name: /Simulate a class/ }).click();
  await expect(page.getByText(/^\d+ students started, \d+ finished\.$/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('table', { name: 'Every student, every task' })).toBeVisible();

  // The set approved with this code carries the lesson chart on Q1. The demo's older sets do not.
  await page.goto('/s/assignments');
  await page.getByText('Labor and Employment').first().click();
  await expect(page).toHaveURL(/\/Q1$/);
  const box = page.locator('.fl-box');
  await expect(box.getByRole('heading', { name: 'From the lesson' })).toBeVisible();
  const columns = box.getByRole('group', { name: 'Column to show' }).getByRole('button');
  await expect(columns.first()).toHaveAttribute('aria-pressed', 'true');
  await columns.nth(1).click();
  await expect(columns.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(columns.first()).toHaveAttribute('aria-pressed', 'false');
  const bar = box.locator('.fl-bar').first();
  await bar.click();
  await expect(bar).toHaveAttribute('aria-pressed', 'true');
  await expect(box.locator('.fl-say')).not.toContainText('Select a bar');
  // The bar's label fades in; its contrast only counts once it has.
  await page.waitForFunction(() => document.querySelector('.fl-box')!.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
  const { violations } = await new AxeBuilder({ page }).include('.fl-box').analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ' ' + v.nodes[0]?.html.slice(0, 100))).toEqual([]);
  await expectNoSideScroll(page);
});

test('tracking after Jump to T14 shows the class and a trace', async ({ page }) => {
  await page.goto('/t/lessons');
  await openDemoMenu(page);
  await page.getByRole('button', { name: /T14/ }).click();
  await expect(page.getByRole('button', { name: /T14/ })).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText(/Jumped to T14/)).toBeVisible();
  await page.getByRole('link', { name: /Lesson 8/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Class results', level: 1 })).toBeVisible();
  await expect(page.getByText(/^\d+ students started, \d+ finished\.$/)).toBeVisible();
  await expect(page.getByRole('group', { name: 'Answers by outcome' })).toBeVisible();
  await expectAccessible(page, 'T14');
  await expectNoSideScroll(page);
  // The tooltip opens on keyboard focus, so reach the square with Tab rather than a scripted focus.
  const square = page.getByRole('link', { name: /^Student \d+, Q1, / }).first();
  await square.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(square).toBeFocused();
  await expect(page.locator('.cr-tip')).toBeVisible();
  await expectAccessible(page, 'T14 tooltip');
  const onlyFollowUp = page.getByRole('switch', { name: 'Show only students who need follow-up' });
  await onlyFollowUp.check();
  await expectAccessible(page, 'T14 follow-up');
  await onlyFollowUp.uncheck();
  await page.getByRole('tab', { name: /Common mistakes/ }).click();
  await expectAccessible(page, 'T14 mistakes');
  await page.getByRole('tab', { name: 'Overview' }).click();
  await page.getByRole('link', { name: /^Student \d+, Q1, / }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: /^Student \d+$/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Q1 / })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 3, name: /^First answer, / })).toBeVisible();
  await expect(page.getByText(/^Why it is (right|wrong):$/).first()).toBeVisible();
  // The message fades out about now; half-faded text has no contrast worth measuring.
  await expect(page.getByText(/Jumped to T14/)).toHaveCount(0);
  await expectAccessible(page, 'T15');
  await expectNoSideScroll(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await expectNoSideScroll(page);
  await expectAccessible(page, 'T15 narrow');
});

test('two browsers never see each other', async ({ browser }) => {
  const [one, two] = await Promise.all([browser.newContext(), browser.newContext()]);
  const [first, second] = await Promise.all([one.newPage(), two.newPage()]);
  await first.goto('/t/lessons');
  await first.getByRole('link', { name: /Lesson 8/ }).first().waitFor();
  const href = await first.getByRole('link', { name: /Lesson 8/ }).first().getAttribute('href');
  await second.goto('/t/lessons');
  await second.getByRole('link', { name: /Lesson 8/ }).first().waitFor();
  expect(await second.getByRole('link', { name: /Lesson 8/ }).first().getAttribute('href')).not.toBe(href);
  await one.close();
  await two.close();
});

test.describe('a first visit', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('the tour walks through the demo drawer once, and the drawer never scrolls sideways', async ({ page }) => {
    await page.goto('/t/lessons');
    await expect(page.getByRole('heading', { name: 'Your demo menu' })).toBeVisible();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Jump to any point' })).toBeVisible();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Try something', level: 2 })).toBeVisible();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.getByRole('dialog', { name: 'Explore the demo' })).toBeVisible();
    const sideways = await page.getByRole('dialog', { name: 'Explore the demo' }).evaluate((drawer) => drawer.scrollWidth - drawer.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Explore the demo' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your demo menu' })).toHaveCount(0);
  });
});
