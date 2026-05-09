import { test, expect } from '@playwright/test';

test('scaffold renders at 375px with no console errors or warnings', async ({ page }) => {
  const consoleErrors: string[] = [];
  const consoleWarnings: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
    if (msg.type() === 'warning') consoleWarnings.push(msg.text());
  });
  page.on('pageerror', (err) => {
    consoleErrors.push(`pageerror: ${err.message}`);
  });

  await page.goto('/');

  await expect(page).toHaveTitle('MemberMitra');
  await expect(page.getByRole('heading', { name: 'MemberMitra' })).toBeVisible();

  await page.screenshot({
    path: 'tests/e2e/screenshots/scaffold-mobile-375.png',
    fullPage: true,
  });

  expect(consoleErrors, `console errors:\n${consoleErrors.join('\n')}`).toEqual([]);
  expect(consoleWarnings, `console warnings:\n${consoleWarnings.join('\n')}`).toEqual([]);
});
