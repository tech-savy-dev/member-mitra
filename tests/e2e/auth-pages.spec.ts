import { test, expect, type Page } from '@playwright/test';

// Capture every console.error / warning / page error and assert at the end of
// each test that none fired. Mirrors the bar set in scaffold E2E in 1.1.
function attachConsoleSpy(page: Page): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
    if (msg.type() === 'warning') warnings.push(msg.text());
  });
  page.on('pageerror', (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  return { errors, warnings };
}

test.describe('auth pages @ 375px', () => {
  test('root redirects unauthenticated visitors to /login', async ({ page }) => {
    const spy = attachConsoleSpy(page);

    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);

    expect(spy.errors, `console errors:\n${spy.errors.join('\n')}`).toEqual([]);
    expect(spy.warnings, `console warnings:\n${spy.warnings.join('\n')}`).toEqual([]);
  });

  test('/login renders the login form with mobile-friendly attrs', async ({ page }) => {
    const spy = attachConsoleSpy(page);

    await page.goto('/login');

    await expect(page.getByText('MemberMitra', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: /log in to your gym/i })).toBeVisible();

    const email = page.getByLabel('Email');
    await expect(email).toBeVisible();
    await expect(email).toHaveAttribute('type', 'email');
    await expect(email).toHaveAttribute('inputmode', 'email');
    await expect(email).toHaveAttribute('autocomplete', 'email');

    const password = page.getByLabel('Password');
    await expect(password).toBeVisible();
    await expect(password).toHaveAttribute('type', 'password');
    await expect(password).toHaveAttribute('autocomplete', 'current-password');

    const submit = page.getByRole('button', { name: /^log in$/i });
    await expect(submit).toBeVisible();
    const box = await submit.boundingBox();
    expect(box, 'submit button must be at least 44x44 px (CLAUDE.md sec. 9)').not.toBeNull();
    if (box) {
      expect(box.height).toBeGreaterThanOrEqual(44);
    }

    await expect(page.getByRole('link', { name: /create a gym account/i })).toHaveAttribute(
      'href',
      '/signup',
    );

    await page.screenshot({
      path: 'tests/e2e/screenshots/login-mobile-375.png',
      fullPage: true,
    });

    expect(spy.errors, `console errors:\n${spy.errors.join('\n')}`).toEqual([]);
    expect(spy.warnings, `console warnings:\n${spy.warnings.join('\n')}`).toEqual([]);
  });

  test('/signup renders the four-field signup form', async ({ page }) => {
    const spy = attachConsoleSpy(page);

    await page.goto('/signup');

    await expect(page.getByRole('heading', { name: /create your gym account/i })).toBeVisible();
    await expect(page.getByLabel('Gym name')).toBeVisible();
    await expect(page.getByLabel('Your full name')).toBeVisible();
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.getByRole('button', { name: /create gym account/i })).toBeVisible();
    await expect(page.getByLabel('Password')).toHaveAttribute('autocomplete', 'new-password');
    await expect(page.getByRole('link', { name: /log in/i })).toHaveAttribute('href', '/login');

    await page.screenshot({
      path: 'tests/e2e/screenshots/signup-mobile-375.png',
      fullPage: true,
    });

    expect(spy.errors, `console errors:\n${spy.errors.join('\n')}`).toEqual([]);
    expect(spy.warnings, `console warnings:\n${spy.warnings.join('\n')}`).toEqual([]);
  });

  test('client-side validation surfaces error without hitting Supabase', async ({ page }) => {
    const spy = attachConsoleSpy(page);

    await page.goto('/login');

    // Submit with no email or password -> auth lib's validateEmail fires first.
    await page.getByRole('button', { name: /^log in$/i }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/email/i);

    expect(spy.errors, `console errors:\n${spy.errors.join('\n')}`).toEqual([]);
    expect(spy.warnings, `console warnings:\n${spy.warnings.join('\n')}`).toEqual([]);
  });
});
