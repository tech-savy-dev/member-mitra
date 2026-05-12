// Verifies the authenticated AppShell renders, the sidebar lists every module,
// every nav link navigates to the matching page, and the mobile drawer works.
// Hits real local Supabase (signs up a fresh gym each run, unique email).

import { test, expect, type Page } from '@playwright/test';

const RUN_ID = Date.now();

const NAV = [
  { label: 'Dashboard', path: '/dashboard', heading: /welcome back/i },
  { label: 'Members', path: '/members', heading: /^members$/i },
  { label: 'Plans', path: '/plans', heading: /^plans$/i },
  { label: 'Payments', path: '/payments', heading: /^payments$/i },
  { label: 'Reminders', path: '/reminders', heading: /^reminders$/i },
  { label: 'Settings', path: '/settings', heading: /^settings$/i },
] as const;

async function signupFreshGym(page: Page, suffix: string): Promise<void> {
  const email = `e2e-${RUN_ID}-shell-${suffix}@e2e.test`;
  await page.goto('/signup');
  await page.getByLabel('Gym name').fill(`E2E Shell Gym ${suffix}`);
  await page.getByLabel('Your full name').fill('Shell Owner');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correcthorse');
  await page.getByRole('button', { name: /create gym account/i }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
}

test.describe('app shell — desktop (1440 × 900)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('sidebar lists every module and each link navigates correctly', async ({ page }) => {
    await signupFreshGym(page, 'desktop-nav');

    // The sidebar is visible at desktop width.
    const sidebar = page.getByRole('navigation', { name: /primary navigation/i });
    await expect(sidebar).toBeVisible();
    for (const item of NAV) {
      await expect(sidebar.getByRole('link', { name: item.label })).toBeVisible();
    }

    // Walk through every page, capturing one screenshot of the dashboard
    // (the most informative landing view) for visual review.
    await page.screenshot({
      path: 'tests/e2e/screenshots/shell-dashboard-desktop-1440.png',
      fullPage: true,
    });

    for (const item of NAV.slice(1)) {
      await sidebar.getByRole('link', { name: item.label }).click();
      await expect(page).toHaveURL(new RegExp(`${item.path}$`));
      await expect(page.getByRole('heading', { name: item.heading, level: 1 })).toBeVisible();
    }
    await page.screenshot({
      path: 'tests/e2e/screenshots/shell-settings-desktop-1440.png',
      fullPage: true,
    });
  });

  test('user menu surfaces sign-out and routes back to /login', async ({ page }) => {
    await signupFreshGym(page, 'desktop-signout');

    await page.getByRole('button', { name: /open user menu/i }).click();
    await page.getByRole('menuitem', { name: /sign out/i }).click();
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('app shell — mobile (375 × 812)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('hamburger opens the drawer and clicking an item navigates + closes it', async ({
    page,
  }) => {
    await signupFreshGym(page, 'mobile-nav');

    // Sidebar is hidden, drawer trigger is visible.
    await expect(
      page.getByRole('navigation', { name: /primary navigation/i }),
    ).not.toBeVisible();
    await page.screenshot({
      path: 'tests/e2e/screenshots/shell-dashboard-mobile-375.png',
      fullPage: true,
    });

    await page.getByRole('button', { name: /open menu/i }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await page.screenshot({
      path: 'tests/e2e/screenshots/shell-drawer-mobile-375.png',
      fullPage: false,
    });

    await drawer.getByRole('link', { name: 'Payments' }).click();
    await expect(page).toHaveURL(/\/payments$/);
    await expect(page.getByRole('heading', { name: /^payments$/i, level: 1 })).toBeVisible();
    // Drawer should auto-close on navigation.
    await expect(drawer).not.toBeVisible();
  });
});
