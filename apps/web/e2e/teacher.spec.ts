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
  await page.getByRole('button', { name: 'Use sample material' }).click();
  await page.getByLabel(/Source title/).fill('Geography 12, Lesson 8');
  await page.getByLabel(/Reasoning goal/).fill('Students judge whether a statement is fully supported by evidence.');
  await page.getByLabel(/Lesson set title/).fill('Labor and Employment');
  await page.getByLabel(/Subject/).fill('Geography');
  await page.getByLabel(/Topic/).fill('Labor');
  await expectAccessible(page, 'T1');
  await page.getByRole('button', { name: 'Analyze material' }).click();

  await page.getByRole('button', { name: 'Continue: Clarify material →' }).click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/clarify/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Clarify material' })).toBeVisible();
  await expectAccessible(page, 'T3');
  const keepOpen = page.getByRole('button', { name: 'Keep open (bounded)' });
  const openPoints = await keepOpen.count();
  await keepOpen.first().click();
  await page.getByLabel('What the lesson may say').fill('Shares only');
  await page.getByLabel('Why it stays open').fill('The table has no totals');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(keepOpen).toHaveCount(openPoints - 1);
  await page.getByRole('button', { name: 'Use selected suggestion' }).first().click();
  await expect(page.getByRole('link', { name: 'Continue: Source review →' })).toBeVisible();
  await page.getByRole('link', { name: 'Continue: Source review →' }).click();

  await expect(page.getByRole('heading', { name: 'Source review' })).toBeVisible();
  await expectAccessible(page, 'T5');
  await page.getByRole('button', { name: 'Approve source (Approval 1)' }).click();

  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.getByText('Q4 needs your decision')).toBeVisible({ timeout: 60_000 });
  await expectAccessible(page, 'T6');
  await page.getByRole('button', { name: 'Regenerate Q4 with this choice' }).click();
  await expect(page.getByRole('link', { name: /Q4\s*Counterargument/ })).toBeVisible({ timeout: 60_000 });

  await page.getByRole('link', { name: /Q1\s*Statement \+ evidence/ }).click();
  await expect(page.getByRole('heading', { name: 'Checks', level: 3, exact: true })).toBeVisible();
  await expectAccessible(page, 'T7');
  await page.getByRole('button', { name: 'Quick edit statement D' }).click();
  await page.locator('#edit-A4').fill('The share of workers in services decreased, giving way to industry and construction.');
  await page.getByRole('button', { name: 'Save and recheck' }).click();
  // The saved wording shows in the list, and the edit buttons come back once the recheck is done.
  await expect(page.locator('.items .m', { hasText: 'The share of workers in services decreased' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Quick edit statement D' })).toBeEnabled({ timeout: 60_000 });

  await page.getByRole('link', { name: /Go to Approval 2/ }).click();
  await expect(page.getByRole('heading', { name: 'Task approval' })).toBeVisible();
  await expectAccessible(page, 'T12');

  await page.getByRole('button', { name: 'Accept with a reason' }).click();
  await page.getByLabel('Accept warning, give a reason').fill('Fits this class');
  await page.getByRole('button', { name: 'Save decision' }).click();

  await page.getByRole('link', { name: 'Open to fix' }).click();
  await expect(page).toHaveURL(new RegExp('tasks/Q4$'));
  await page.getByRole('button', { name: 'Edit Prompt 2' }).click();
  await page.locator('#prompt-TN2').fill('What else would you need to know before saying that agriculture is weaker?');
  await page.getByRole('button', { name: 'Save and recheck' }).click();
  await expect(page.locator('.prompt-list .say', { hasText: 'before saying that agriculture is weaker' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('The preview is outdated because you just edited it.')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByRole('link', { name: /Q4\s*Counterargument\s*Passed machine checks/ })).toBeVisible({ timeout: 60_000 });

  await page.getByRole('link', { name: /Go to Approval 2/ }).click();
  for (const slot of ['Q1', 'Q2', 'Q3', 'Q4', 'Q5']) {
    await page.getByRole('button', { name: `Review ${slot}` }).click();
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: `Approve ${slot}` }).click();
    await expect(page.getByRole('button', { name: `Review ${slot}` })).toHaveCount(0);
  }
  await page.getByRole('link', { name: 'Assign (5/5)' }).click();
  await expect(page.getByRole('heading', { name: 'Assign', exact: true })).toBeVisible();
  await expectAccessible(page, 'T13');
  await page.getByRole('button', { name: 'Assign', exact: true }).click();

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
