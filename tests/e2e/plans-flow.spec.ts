// Real-DB E2E for the plans CRUD flow + cross-tenant isolation.
// Prereq: `supabase start` must have the local API on :54321. Each test uses
// a unique email + plan name so reruns never collide with the
// (gym_id, name) unique constraint.

import { test, expect, type Page } from '@playwright/test';

const RUN_ID = Date.now();

type ConsoleSpy = { errors: string[]; warnings: string[] };

function attachConsoleSpy(page: Page): ConsoleSpy {
  const spy: ConsoleSpy = { errors: [], warnings: [] };
  page.on('console', (msg) => {
    if (msg.type() === 'error') spy.errors.push(msg.text());
    if (msg.type() === 'warning') spy.warnings.push(msg.text());
  });
  page.on('pageerror', (err) => {
    spy.errors.push(`pageerror: ${err.message}`);
  });
  return spy;
}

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
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
}

// Open the "Add plan" dialog from the header CTA. Both the header CTA and
// (when empty) the empty-state CTA have the same name; .first() targets the
// header one consistently.
async function openAddPlanDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^add plan$/i }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

test.describe('plans CRUD against local Supabase', () => {
  test('signup -> add -> edit -> delete in the same gym', async ({ page }) => {
    const spy = attachConsoleSpy(page);
    const email = `e2e-${RUN_ID}-plans@e2e.test`;
    const gymName = `E2E Plans Gym ${RUN_ID}`;
    // RUN_ID-suffixed so reruns don't trip the (gym_id, name) unique constraint.
    const planName = `Monthly-${RUN_ID}`;
    const renamedPlan = `Quarterly-${RUN_ID}`;

    await fillSignup(page, {
      gymName,
      fullName: 'Plans Owner',
      email,
      password: 'correcthorse',
    });

    await page.goto('/plans');

    // Empty state.
    await expect(page.getByRole('heading', { name: /^plans$/i, level: 1 })).toBeVisible();
    await expect(page.getByText(/no plans yet/i)).toBeVisible();

    // Add via the Monthly quick-pick + manual price.
    await openAddPlanDialog(page);
    const addDialog = page.getByRole('dialog');
    await addDialog.getByLabel(/^name/i).fill(planName);
    await addDialog.getByRole('button', { name: /monthly · 30d/i }).click();
    await addDialog.getByLabel(/price/i).fill('1500');
    await addDialog.getByRole('button', { name: /^add plan$/i }).click();

    // Dialog closed + row in mobile list (default Playwright project is 375 px).
    await expect(addDialog).toBeHidden();
    const list = page.getByRole('list', { name: 'Plans' });
    await expect(list.getByText(planName)).toBeVisible();
    await expect(list.getByText('₹1,500')).toBeVisible();
    await expect(list.getByText(/30 days/)).toBeVisible();

    // Edit -> rename + bump duration via Quarterly preset.
    await page
      .getByRole('button', { name: new RegExp(`actions for ${planName}`, 'i') })
      .first()
      .click();
    await page.getByRole('menuitem', { name: /^edit$/i }).click();
    const editDialog = page.getByRole('dialog');
    await expect(editDialog).toBeVisible();
    // Quarterly chip should NOT be active yet (current value is 30, not 90).
    await expect(
      editDialog.getByRole('button', { name: /quarterly · 90d/i }),
    ).toHaveAttribute('aria-pressed', 'false');
    await editDialog.getByLabel(/^name/i).fill(renamedPlan);
    await editDialog.getByRole('button', { name: /quarterly · 90d/i }).click();
    await editDialog.getByRole('button', { name: /save changes/i }).click();
    await expect(editDialog).toBeHidden();
    await expect(list.getByText(renamedPlan)).toBeVisible();
    await expect(list.getByText(/90 days/)).toBeVisible();
    await expect(list.getByText(planName)).toHaveCount(0);

    // Delete.
    await page
      .getByRole('button', { name: new RegExp(`actions for ${renamedPlan}`, 'i') })
      .first()
      .click();
    await page.getByRole('menuitem', { name: /^delete$/i }).click();
    const deleteDialog = page.getByRole('dialog');
    await expect(deleteDialog).toBeVisible();
    await expect(
      deleteDialog.getByRole('heading', { name: new RegExp(`delete ${renamedPlan}`, 'i') }),
    ).toBeVisible();
    // Confirm the SET NULL reassurance copy is shown.
    await expect(deleteDialog.getByText(/keep their current expiry date/i)).toBeVisible();
    await deleteDialog.getByRole('button', { name: /^delete plan$/i }).click();
    await expect(deleteDialog).toBeHidden();

    // Back to empty.
    await expect(page.getByText(/no plans yet/i)).toBeVisible();
    await expect(page.getByText(renamedPlan)).toHaveCount(0);

    expect(spy.errors, `console errors:\n${spy.errors.join('\n')}`).toEqual([]);
    expect(spy.warnings, `console warnings:\n${spy.warnings.join('\n')}`).toEqual([]);
  });

  test('cross-tenant isolation: plan added in Gym A is invisible in Gym B', async ({
    browser,
  }) => {
    const ctxA = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const ctxB = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const spyA = attachConsoleSpy(pageA);
    const spyB = attachConsoleSpy(pageB);

    const emailA = `e2e-${RUN_ID}-plans-tenant-a@e2e.test`;
    const emailB = `e2e-${RUN_ID}-plans-tenant-b@e2e.test`;
    const gymA = `E2E Plans Tenant A ${RUN_ID}`;
    const gymB = `E2E Plans Tenant B ${RUN_ID}`;
    // The same plan name in both gyms is fine -- (gym_id, name) is unique
    // *within* a gym, not across. RLS hides A's plan from B even with a
    // colliding name.
    const planName = `Annual-${RUN_ID}`;

    await fillSignup(pageA, {
      gymName: gymA,
      fullName: 'Owner A',
      email: emailA,
      password: 'correcthorse',
    });
    await fillSignup(pageB, {
      gymName: gymB,
      fullName: 'Owner B',
      email: emailB,
      password: 'correcthorse',
    });

    // A adds a plan.
    await pageA.goto('/plans');
    await openAddPlanDialog(pageA);
    const dialogA = pageA.getByRole('dialog');
    await dialogA.getByLabel(/^name/i).fill(planName);
    await dialogA.getByRole('button', { name: /yearly · 365d/i }).click();
    await dialogA.getByLabel(/price/i).fill('12000');
    await dialogA.getByRole('button', { name: /^add plan$/i }).click();
    await expect(dialogA).toBeHidden();
    const listA = pageA.getByRole('list', { name: 'Plans' });
    await expect(listA.getByText(planName)).toBeVisible();

    // B opens /plans -> must see empty state, not A's plan.
    await pageB.goto('/plans');
    await expect(pageB.getByText(/no plans yet/i)).toBeVisible();
    await expect(pageB.getByText(planName)).toHaveCount(0);
    await expect(pageB.getByText('₹12,000')).toHaveCount(0);

    await ctxA.close();
    await ctxB.close();

    expect(spyA.errors, `A console errors:\n${spyA.errors.join('\n')}`).toEqual([]);
    expect(spyA.warnings, `A console warnings:\n${spyA.warnings.join('\n')}`).toEqual([]);
    expect(spyB.errors, `B console errors:\n${spyB.errors.join('\n')}`).toEqual([]);
    expect(spyB.warnings, `B console warnings:\n${spyB.warnings.join('\n')}`).toEqual([]);
  });
});
