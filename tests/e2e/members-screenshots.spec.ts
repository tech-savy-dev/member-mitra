// Captures Members page screenshots at 375 px in the three states that
// reviewers should eyeball: empty, loaded, and add-dialog-open. Lives in
// e2e so it shares the Playwright runner + dev server; gets skipped on CI.

import { test, type Page } from '@playwright/test';

const RUN_ID = Date.now();

async function fillSignup(
  page: Page,
  values: { gymName: string; fullName: string; email: string; password: string },
): Promise<void> {
  await page.goto('/signup');
  await page.getByLabel('Gym name').fill(values.gymName);
  await page.getByLabel('Your full name').fill(values.fullName);
  await page.getByLabel('Email').fill(values.email);
  await page.getByLabel('Password').fill(values.password);
  await page.getByRole('button', { name: /create gym account/i }).click();
  await page.waitForURL(/\/dashboard$/, { timeout: 15_000 });
}

test.describe.configure({ mode: 'serial' });

test.describe('members page screenshots @ 375px', () => {
  test('empty + loaded + add-dialog states', async ({ page }) => {
    test.skip(!!process.env.CI, 'screenshots are dev-only');

    const email = `e2e-${RUN_ID}-shots@e2e.test`;
    const gymName = `E2E Screenshots ${RUN_ID}`;

    await fillSignup(page, {
      gymName,
      fullName: 'Shots Owner',
      email,
      password: 'correcthorse',
    });

    // 1. Empty state.
    await page.goto('/members');
    await page.getByText(/no members yet/i).waitFor();
    await page.screenshot({
      path: 'tests/e2e/screenshots/members-empty-375.png',
      fullPage: true,
    });

    // 2. Add dialog open with an empty form.
    await page.getByRole('button', { name: /^add member$/i }).first().click();
    await page.getByRole('dialog').waitFor();
    // Wait for the scale-in animation (200 ms per DESIGN.md §8) to settle so
    // the screenshot reflects the final layout, not a mid-transition frame.
    await page.waitForTimeout(400);
    await page.screenshot({
      path: 'tests/e2e/screenshots/members-add-dialog-375.png',
      // Viewport-only -- I want to see exactly what fits on the 375 px screen.
      fullPage: false,
    });

    // 3. Loaded state with one row.
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^name/i).fill('Asha Patel');
    await dialog.getByLabel(/^phone/i).fill(`98${String(RUN_ID).slice(-8)}`.slice(0, 10));
    await dialog.getByRole('button', { name: /^add member$/i }).click();
    await page
      .getByRole('list', { name: 'Members' })
      .getByText('Asha Patel')
      .waitFor();
    // Let the success toast settle out so the screenshot is clean.
    await page.waitForTimeout(4500);
    await page.screenshot({
      path: 'tests/e2e/screenshots/members-loaded-375.png',
      fullPage: true,
    });
  });
});
