// Real-DB E2E for the dashboard's KPI tiles + lazy-loaded analytics charts.
// Prereq: `supabase start` must have the local API on :54321. Each test uses
// a unique email + member phones so reruns never collide.
//
// What this covers (Step 5.1c in the Build Order):
//   1. Active members + Expiring this week tiles show counts that match the
//      real member set we just seeded (not the placeholder "…" or "—").
//   2. Both Recharts containers (lazy-loaded from a separate chunk) actually
//      mount with their accessible labels intact -- implicit proof that the
//      `React.lazy(() => import(...))` split in DashboardPage resolves on
//      /dashboard without throwing.
//   3. No console errors / warnings on the route.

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

// IST "today + days" as YYYY-MM-DD. Used to fill the <input type="date">
// "Joined on" control with a backdated value relative to run time -- so the
// spec doesn't drift over months (HANDOVER 5.1c rule: "DO NOT hardcode YMD
// dates"). Mirrors the math in src/utils/date.ts's addDays/todayIN.
function istTodayPlusDaysYMD(days: number): string {
  const todayIST = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(new Date());
  const [y, m, d] = todayIST.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d) + days * 86_400_000;
  const next = new Date(utcMs);
  const yyyy = next.getUTCFullYear();
  const mm = String(next.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(next.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

// Same phone slot trick as members-flow.spec.ts: derive a 10-digit local
// number from RUN_ID so two members in the same gym don't collide on the
// UNIQUE(gym_id, phone) constraint.
function phoneSlot(slot: number): { input: string; canonical: string } {
  const tail = String(RUN_ID).slice(-7);
  const local = `9${tail}${String(slot).padStart(2, '0')}`;
  const ten = local.slice(0, 10).padEnd(10, '0');
  return { input: ten, canonical: `+91${ten}` };
}

test.describe('dashboard KPIs + analytics charts against local Supabase', () => {
  test('two seeded members drive both KPI tiles and render both charts', async ({ page }) => {
    const spy = attachConsoleSpy(page);
    const email = `e2e-${RUN_ID}-dashboard@e2e.test`;
    const gymName = `E2E Dashboard Gym ${RUN_ID}`;
    const planName = `Monthly-Dashboard-${RUN_ID}`;
    const phoneOld = phoneSlot(1);
    const phoneSoon = phoneSlot(2);

    // Member A -- joined ~5 months ago. With a 30-day plan, expiry has long
    // since passed -> 'expired', so this member counts toward the cumulative
    // growth chart but stays out of BOTH KPI counts.
    const joinedOnOld = istTodayPlusDaysYMD(-150);
    // Member B -- joined 27 days ago. With the same 30-day plan, expiry lands
    // at today + 3, comfortably inside the 7-day "expiring this week" window
    // AND still in the future, so the member is 'active' too.
    const joinedOnSoon = istTodayPlusDaysYMD(-27);

    await fillSignup(page, {
      gymName,
      fullName: 'Dashboard Owner',
      email,
      password: 'correcthorse',
    });

    // 1. Create a 30-day plan so the member form's plan picker has something
    //    to assign (and auto-compute expiry from).
    await page.goto('/plans');
    await page.getByRole('button', { name: /^add plan$/i }).first().click();
    const planDialog = page.getByRole('dialog');
    await planDialog.getByLabel(/^name/i).fill(planName);
    await planDialog.getByRole('button', { name: /monthly · 30d/i }).click();
    await planDialog.getByLabel(/price/i).fill('1500');
    await planDialog.getByRole('button', { name: /^add plan$/i }).click();
    await expect(planDialog).toBeHidden();

    // 2. Add Member A (long-ago join, expired -- drives the growth chart).
    await page.goto('/members');
    await page.getByRole('button', { name: /^add member$/i }).first().click();
    let addDialog = page.getByRole('dialog');
    await addDialog.getByLabel(/^name/i).fill('Old Member');
    await addDialog.getByLabel(/^phone/i).fill(phoneOld.input);
    // No `$` anchor: required fields render a visible "*" span next to the
    // label text, and Playwright's accessible-name calc includes it. Same
    // pattern as members-flow.spec.ts's /^name/i etc.
    await addDialog.getByLabel(/^joined on/i).fill(joinedOnOld);
    await addDialog.getByLabel(/^plan$/i).selectOption({ label: `${planName} (30 days)` });
    await addDialog.getByRole('button', { name: /^add member$/i }).click();
    await expect(addDialog).toBeHidden();

    // 3. Add Member B (recent join -- drives both KPI tiles).
    await page.getByRole('button', { name: /^add member$/i }).first().click();
    addDialog = page.getByRole('dialog');
    await addDialog.getByLabel(/^name/i).fill('Soon Member');
    await addDialog.getByLabel(/^phone/i).fill(phoneSoon.input);
    await addDialog.getByLabel(/^joined on/i).fill(joinedOnSoon);
    await addDialog.getByLabel(/^plan$/i).selectOption({ label: `${planName} (30 days)` });
    await addDialog.getByRole('button', { name: /^add member$/i }).click();
    await expect(addDialog).toBeHidden();

    // 4. KPI tiles -- Member B should be the only active AND only expiring.
    //    The tile DOM is a <p>label</p> + sibling <p>value</p> wrapped in a
    //    Card; .locator('..') climbs to the wrapper so toContainText sees the
    //    rendered count instead of the loading dots or em-dash.
    await page.goto('/dashboard');
    const activeStat = page
      .locator('p')
      .filter({ hasText: /^Active members$/i })
      .first()
      .locator('..');
    const expiringStat = page
      .locator('p')
      .filter({ hasText: /^Expiring this week$/i })
      .first()
      .locator('..');
    await expect(activeStat).toContainText('1');
    await expect(expiringStat).toContainText('1');

    // 5. Lazy analytics chunk has resolved when these aria-labels appear.
    //    Using getByRole('img', ...) per the HANDOVER guidance instead of a
    //    fixed timeout -- the import is async and arrives after first paint.
    await expect(page.getByRole('img', { name: /member growth chart/i })).toBeVisible();
    await expect(page.getByRole('img', { name: /payment methods chart/i })).toBeVisible();

    // 6. Card headings render alongside the SVG -- proves the wrapping Card +
    //    icon tile didn't get stranded behind the Suspense boundary.
    await expect(page.getByRole('heading', { name: /^member growth$/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^payment methods$/i })).toBeVisible();

    expect(spy.errors, `console errors:\n${spy.errors.join('\n')}`).toEqual([]);
    expect(spy.warnings, `console warnings:\n${spy.warnings.join('\n')}`).toEqual([]);
  });
});
