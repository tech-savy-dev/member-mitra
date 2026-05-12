// Captures the /style-guide page at three viewports x two color schemes for
// visual review. Asserts zero console errors / page errors at each variant.

import { test, expect, type ViewportSize } from '@playwright/test';

type Variant = {
  name: string;
  viewport: ViewportSize;
};

const VARIANTS: Variant[] = [
  { name: 'mobile-375', viewport: { width: 375, height: 812 } },
  { name: 'tablet-768', viewport: { width: 768, height: 1024 } },
  { name: 'desktop-1440', viewport: { width: 1440, height: 900 } },
];

const MODES: ('light' | 'dark')[] = ['light', 'dark'];

test.describe('style-guide @ multi-viewport, light + dark', () => {
  for (const v of VARIANTS) {
    for (const mode of MODES) {
      test(`${v.name} ${mode}`, async ({ browser }) => {
        const ctx = await browser.newContext({
          viewport: v.viewport,
          colorScheme: mode,
        });
        const page = await ctx.newPage();
        const errors: string[] = [];
        page.on('console', (msg) => {
          if (msg.type() === 'error') errors.push(msg.text());
        });
        page.on('pageerror', (err) => {
          errors.push(`pageerror: ${err.message}`);
        });

        await page.goto('/style-guide');

        // Theme provider resolves on mount; wait for it to commit before snap.
        if (mode === 'dark') {
          await expect(page.locator('html')).toHaveClass(/dark/);
        } else {
          await expect(page.locator('html')).not.toHaveClass(/dark/);
        }

        await expect(
          page.getByRole('heading', { name: /design system showcase/i }),
        ).toBeVisible();
        await expect(page.getByText('Active members')).toBeVisible();
        await expect(page.getByRole('button', { name: /add member/i }).first()).toBeVisible();

        // Let Inter finish loading + any animations settle.
        await page.waitForLoadState('networkidle');

        await page.screenshot({
          path: `tests/e2e/screenshots/style-guide-${v.name}-${mode}.png`,
          fullPage: true,
        });

        // Filter benign favicon 404 noise -- the dev server has no favicon yet.
        const realErrors = errors.filter(
          (e) => !/favicon|Failed to load resource.*404/.test(e),
        );
        expect(realErrors, `errors at ${v.name} ${mode}:\n${realErrors.join('\n')}`).toEqual([]);

        await ctx.close();
      });
    }
  }
});
