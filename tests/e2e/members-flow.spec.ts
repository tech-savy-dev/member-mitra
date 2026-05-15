// Real-DB E2E for the members CRUD flow + cross-tenant isolation.
// Prereq: `supabase start` must have the local API on :54321. Each test uses
// a unique email + member phone so reruns never collide.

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

// Open the "Add member" dialog from the header CTA. Both the header CTA and
// (when empty) the empty-state CTA have the same name; .first() consistently
// targets the header one.
async function openAddMemberDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^add member$/i }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

// Pick the unique 10-digit local-mobile portion of a phone for this run. We
// keep cross-tenant phones distinct so we can also exercise the
// same-phone-different-gym vs. dup-phone-same-gym DB constraints (covered by
// the RLS suite -- here we just want them not to collide).
function phoneSlot(slot: number): { input: string; canonical: string } {
  // RUN_ID is ms; take last 7 digits + a 3-digit slot for a 10-digit total.
  const tail = String(RUN_ID).slice(-7);
  const local = `9${tail}${String(slot).padStart(2, '0')}`;
  // Trim or pad to exactly 10 digits.
  const ten = local.slice(0, 10).padEnd(10, '0');
  return { input: ten, canonical: `+91${ten}` };
}

test.describe('members CRUD against local Supabase', () => {
  test('signup -> add -> edit -> delete in the same gym', async ({ page }) => {
    const spy = attachConsoleSpy(page);
    const email = `e2e-${RUN_ID}-members@e2e.test`;
    const gymName = `E2E Members Gym ${RUN_ID}`;
    const phone = phoneSlot(1);

    await fillSignup(page, {
      gymName,
      fullName: 'Members Owner',
      email,
      password: 'correcthorse',
    });

    await page.goto('/members');

    // Empty state.
    await expect(page.getByRole('heading', { name: /^members$/i, level: 1 })).toBeVisible();
    await expect(page.getByText(/no members yet/i)).toBeVisible();

    // Add.
    await openAddMemberDialog(page);
    const addDialog = page.getByRole('dialog');
    await addDialog.getByLabel(/^name/i).fill('Rohan Sharma');
    await addDialog.getByLabel(/^phone/i).fill(phone.input);
    await addDialog.getByLabel(/^email/i).fill(`rohan-${RUN_ID}@e2e.test`);
    await addDialog.getByRole('button', { name: /^add member$/i }).click();

    // Dialog closed + row in list. Scope assertions to the mobile card list
    // (role=list, aria-label="Members") so they don't accidentally match the
    // hidden desktop table cell or the success toast (both contain the same
    // text on mobile viewports).
    await expect(addDialog).toBeHidden();
    const list = page.getByRole('list', { name: 'Members' });
    await expect(list.getByText('Rohan Sharma')).toBeVisible();
    await expect(list.getByText(phone.canonical)).toBeVisible();

    // Edit -> rename.
    await page
      .getByRole('button', { name: /actions for rohan sharma/i })
      .first()
      .click();
    await page.getByRole('menuitem', { name: /^edit$/i }).click();
    const editDialog = page.getByRole('dialog');
    await expect(editDialog).toBeVisible();
    await editDialog.getByLabel(/^name/i).fill('Rohan Renamed');
    await editDialog.getByRole('button', { name: /save changes/i }).click();
    await expect(editDialog).toBeHidden();
    await expect(list.getByText('Rohan Renamed')).toBeVisible();
    await expect(list.getByText('Rohan Sharma')).toHaveCount(0);

    // Delete.
    await page
      .getByRole('button', { name: /actions for rohan renamed/i })
      .first()
      .click();
    await page.getByRole('menuitem', { name: /^delete$/i }).click();
    const deleteDialog = page.getByRole('dialog');
    await expect(deleteDialog).toBeVisible();
    await expect(
      deleteDialog.getByRole('heading', { name: /delete rohan renamed/i }),
    ).toBeVisible();
    await deleteDialog.getByRole('button', { name: /^delete member$/i }).click();
    await expect(deleteDialog).toBeHidden();

    // Back to empty.
    await expect(page.getByText(/no members yet/i)).toBeVisible();
    await expect(page.getByText('Rohan Renamed')).toHaveCount(0);

    // Dashboard KPI reflects the deletion (count back to 0).
    await page.goto('/dashboard');
    const activeStat = page
      .locator('p')
      .filter({ hasText: /^Active members$/i })
      .first()
      .locator('..');
    await expect(activeStat).toContainText('0');

    expect(spy.errors, `console errors:\n${spy.errors.join('\n')}`).toEqual([]);
    expect(spy.warnings, `console warnings:\n${spy.warnings.join('\n')}`).toEqual([]);
  });

  test('cross-tenant isolation: member added in Gym A is invisible in Gym B', async ({
    browser,
  }) => {
    const ctxA = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const ctxB = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const spyA = attachConsoleSpy(pageA);
    const spyB = attachConsoleSpy(pageB);

    const emailA = `e2e-${RUN_ID}-mem-tenant-a@e2e.test`;
    const emailB = `e2e-${RUN_ID}-mem-tenant-b@e2e.test`;
    const gymA = `E2E Members Tenant A ${RUN_ID}`;
    const gymB = `E2E Members Tenant B ${RUN_ID}`;
    const phoneA = phoneSlot(2);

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

    // A adds a member.
    await pageA.goto('/members');
    await openAddMemberDialog(pageA);
    const dialogA = pageA.getByRole('dialog');
    await dialogA.getByLabel(/^name/i).fill('Asha From A');
    await dialogA.getByLabel(/^phone/i).fill(phoneA.input);
    await dialogA.getByRole('button', { name: /^add member$/i }).click();
    await expect(dialogA).toBeHidden();
    const listA = pageA.getByRole('list', { name: 'Members' });
    await expect(listA.getByText('Asha From A')).toBeVisible();

    // B opens /members -> must see empty state, not A's member. (Neither
    // tenant's list container exists for B because B has 0 members and
    // PageEmptyState renders instead -- so a 0-count assertion on the entire
    // page is the right check.)
    await pageB.goto('/members');
    await expect(pageB.getByText(/no members yet/i)).toBeVisible();
    await expect(pageB.getByText('Asha From A')).toHaveCount(0);
    await expect(pageB.getByText(phoneA.canonical)).toHaveCount(0);

    // B's dashboard "Active members" must also remain 0.
    await pageB.goto('/dashboard');
    const activeStatB = pageB
      .locator('p')
      .filter({ hasText: /^Active members$/i })
      .first()
      .locator('..');
    await expect(activeStatB).toContainText('0');

    await ctxA.close();
    await ctxB.close();

    expect(spyA.errors, `A console errors:\n${spyA.errors.join('\n')}`).toEqual([]);
    expect(spyA.warnings, `A console warnings:\n${spyA.warnings.join('\n')}`).toEqual([]);
    expect(spyB.errors, `B console errors:\n${spyB.errors.join('\n')}`).toEqual([]);
    expect(spyB.warnings, `B console warnings:\n${spyB.warnings.join('\n')}`).toEqual([]);
  });
});
