// Real-DB E2E flow against the running local Supabase stack.
// Prereq: `supabase start` must have already brought up the API on :54321.
// Each test uses a unique email so reruns never collide; orphan rows in
// auth.users / gyms / profiles are harmless local-dev cruft, wiped by the
// next `supabase db reset`.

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
}

async function fillLogin(
  page: Page,
  values: { email: string; password: string },
): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(values.email);
  await page.getByLabel('Password').fill(values.password);
  await page.getByRole('button', { name: /^log in$/i }).click();
}

test.describe('auth flow against local Supabase', () => {
  test('signup -> dashboard -> sign out -> log back in', async ({ page }) => {
    const spy = attachConsoleSpy(page);
    const email = `e2e-${RUN_ID}-flow@e2e.test`;
    const gymName = `E2E Flow Gym ${RUN_ID}`;

    await fillSignup(page, {
      gymName,
      fullName: 'Flow Owner',
      email,
      password: 'correcthorse',
    });

    // Wait for redirect, allowing for Supabase round-trip + profile fetch.
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: gymName })).toBeVisible();
    await expect(page.getByText(/welcome, flow owner/i)).toBeVisible();

    await page.screenshot({
      path: 'tests/e2e/screenshots/dashboard-mobile-375.png',
      fullPage: true,
    });

    await page.getByRole('button', { name: /sign out/i }).click();
    await expect(page).toHaveURL(/\/login$/);

    await fillLogin(page, { email, password: 'correcthorse' });
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: gymName })).toBeVisible();

    expect(spy.errors, `console errors:\n${spy.errors.join('\n')}`).toEqual([]);
    expect(spy.warnings, `console warnings:\n${spy.warnings.join('\n')}`).toEqual([]);
  });

  test('signup with wrong password on subsequent login surfaces the lib error', async ({ page }) => {
    const spy = attachConsoleSpy(page);
    const email = `e2e-${RUN_ID}-wrongpass@e2e.test`;
    const gymName = `E2E Wrong Pass Gym ${RUN_ID}`;

    await fillSignup(page, {
      gymName,
      fullName: 'Wrong Pass Owner',
      email,
      password: 'rightpassword',
    });
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });

    // Sign out and try logging in with the wrong password.
    await page.getByRole('button', { name: /sign out/i }).click();
    await expect(page).toHaveURL(/\/login$/);

    await fillLogin(page, { email, password: 'wrongpassword' });

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/don.?t match/i);
    // Stayed on /login.
    await expect(page).toHaveURL(/\/login$/);

    // Filter out the expected 400 from GoTrue's invalid-credentials response;
    // the browser logs it before our auth lib translates it for the user.
    const unexpectedErrors = spy.errors.filter(
      (e) => !/Failed to load resource.*400/.test(e),
    );
    expect(unexpectedErrors, `unexpected errors:\n${unexpectedErrors.join('\n')}`).toEqual([]);
    expect(spy.warnings, `console warnings:\n${spy.warnings.join('\n')}`).toEqual([]);
  });

  test('cross-tenant isolation: two gym owners in two contexts only see their own gym', async ({
    browser,
  }) => {
    const ctxA = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const ctxB = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const spyA = attachConsoleSpy(pageA);
    const spyB = attachConsoleSpy(pageB);

    const emailA = `e2e-${RUN_ID}-tenant-a@e2e.test`;
    const emailB = `e2e-${RUN_ID}-tenant-b@e2e.test`;
    const gymA = `E2E Tenant A ${RUN_ID}`;
    const gymB = `E2E Tenant B ${RUN_ID}`;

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

    await expect(pageA).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
    await expect(pageB).toHaveURL(/\/dashboard$/, { timeout: 15_000 });

    // Each owner sees their own gym name as the page heading.
    await expect(pageA.getByRole('heading', { name: gymA })).toBeVisible();
    await expect(pageB.getByRole('heading', { name: gymB })).toBeVisible();

    // Each owner does NOT see the other's gym name anywhere on the page.
    await expect(pageA.getByText(gymB, { exact: true })).toHaveCount(0);
    await expect(pageB.getByText(gymA, { exact: true })).toHaveCount(0);

    // And each sees their own owner name in the welcome line, not the other's.
    await expect(pageA.getByText(/welcome, owner a/i)).toBeVisible();
    await expect(pageB.getByText(/welcome, owner b/i)).toBeVisible();
    await expect(pageA.getByText(/owner b/i)).toHaveCount(0);
    await expect(pageB.getByText(/owner a/i)).toHaveCount(0);

    await ctxA.close();
    await ctxB.close();

    expect(spyA.errors, `A console errors:\n${spyA.errors.join('\n')}`).toEqual([]);
    expect(spyA.warnings, `A console warnings:\n${spyA.warnings.join('\n')}`).toEqual([]);
    expect(spyB.errors, `B console errors:\n${spyB.errors.join('\n')}`).toEqual([]);
    expect(spyB.warnings, `B console warnings:\n${spyB.warnings.join('\n')}`).toEqual([]);
  });
});
