# HANDOVER

## Current Status

**Step 5.0 complete (committed at `08cd372`)** — Global schema + formatters catch-up satisfies the new CLAUDE.md §4 / §8 rules. No new product surface yet; this step paid down the rules-debt that blocks Dashboard work.

Suite: typecheck 0 · vitest **286/286** (was 275) · e2e **22/22** · rls **47/0**.

### Commits since last handover

```
08cd372 feat(schema): global gym country/currency + plans.price rename + formatters   # 5.0
88f8b20 docs(rules): adopt token-optimization loop + global adapter rules             # CLAUDE.md
```

### What shipped this step

**Migration `supabase/migrations/0006_global_schema.sql`:**
- `gyms.country text not null default 'IN' check (country ~ '^[A-Z]{2}$')` — ISO 3166-1 alpha-2.
- `gyms.currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$')` — ISO 4217.
- `alter table public.plans rename column price_inr to price` — the CHECK `price >= 0` constraint rides along with the column rename automatically (it was attached by name, not by predicate). Comment updated to drop the "INR rupees" specificity.

**`src/utils/formatters.ts` (replaces `src/utils/currency.ts`):**
- `formatCurrency(amount, currencyCode)` — INR uses `en-IN` locale (lakh grouping: `₹1,00,000` not `₹100,000`); unknown currencies fall back to `en-US`. Formatters cached per `locale|code` so the `Intl.NumberFormat` constructor isn't re-run for every row.
- `getCurrencySymbol(currencyCode)` — uses `formatToParts` on the same cached formatter so the symbol used in input labels stays in lockstep with the symbol in formatted output. Falls back to the raw code if the runtime doesn't surface a symbol part.
- `formatPhone(number, countryCode)` — IN renders `+91 XXXXX XXXXX` (5+5 grouping). Accepts both E.164 (`+919820014523`) and raw 10-digit input. **Returns the input unchanged when the digit count is wrong** so bad data surfaces in the UI instead of being silently truncated. Unknown country codes return the input unchanged.
- Deliberately did NOT add `toE164`. Not used by any caller yet; YAGNI.

**`src/lib/plans.ts`:**
- `CreatePlanInput.priceInr` → `price`. `UpdatePlanPatch.priceInr` → `price`. Validator message dropped the word "rupees".
- Insert/update column writes target `price`.

**UI threading:**
- `PlanFormDialog` gained a required `currencyCode: string` prop. Used for the input label (`Price (${getCurrencySymbol(currencyCode)})`) and for the success-toast description (`formatCurrency(result.data.price, currencyCode)`). No `₹` literal remains.
- `PlansPage` reads `auth.gym.currency` once at the top of the render, threads it into both `PlanFormDialog` instances and into `PlansListBody`. `PlansListBody` got a matching `currencyCode` prop. List cells use `formatCurrency(p.price, currencyCode)`.
- `MemberFormDialog` was untouched — it never rendered currency to begin with (only plan name + duration), so the HANDOVER's "Update MemberFormDialog to use formatCurrency" item was a no-op.

**Tests:**
- `src/types/database.ts` regenerated via `npm run gen:types` (gyms now has country/currency, plans uses `price`).
- `tests/utils/formatters.test.ts` — 16 cases covering INR lakh/crore grouping, free-trial zero, non-finite input, USD fallback, case-insensitive currency codes, symbol extraction, and phone formatting edge cases (wrong digit count returns input unchanged, unknown country pass-through, empty input).
- `tests/lib/plans.test.ts` and `tests/components/plans/PlanFormDialog.test.tsx` — renamed `priceInr` → `price` and `price_inr` → `price`. PlanFormDialog test renders all 4 helper functions now pass `currencyCode="INR"`.
- Gym fixtures in `PlansPage.test.tsx`, `MembersPage.test.tsx`, `DashboardPage.test.tsx` got `country: 'IN'` and `currency: 'INR'` so the regenerated `Gym` row type is satisfied without the `as AuthState` cast quietly masking missing fields.
- `tests/rls.sql` — all `price_inr` column references renamed to `price`. The two test names in §22 still mention "price_inr" in their notices but that's commentary, not column reference.

## Next Steps

Build Order moves to **Step 5.1 — Dashboard KPIs & Recharts**. The schema + utilities groundwork from 5.0 is in place.

Recommended sub-steps:

1. **Step 5.1a — Members predicate + DashboardPage KPI tiles:**
   - `src/utils/members.ts` already has some helpers (see what's there before adding). Add `isExpiringInDays(member, days, todayIST)` predicate — pure function, no React deps, easy to unit-test exhaustively (today IST, tomorrow IST, last day, day-after, NULL expiry, paused/expired statuses).
   - `src/pages/DashboardPage.tsx` — replace the existing placeholder copy with two live tiles: "Active members" (count where status='active' AND current_expiry_date > today IST) and "Expiring this week" (next 7 days). Both should hit `listMembers()` once and derive locally — no separate queries.
   - Loading skeleton + empty state ("Add your first member to see KPIs") + error state, mirroring `PlansPage`/`MembersPage`.

2. **Step 5.1b — Recharts integration:**
   - `npm install recharts` (and update bundle-size note in CLAUDE.md §9 if it pushes near the 200 KB limit — Recharts is ~90 KB gzipped, worth measuring).
   - Member Growth line chart: x-axis = month (last 6), y-axis = cumulative members. Derive from `members[].joined_on`.
   - Payment Method pie chart: placeholder data until Step 7 lands (note clearly in code + a TODO comment with the step number).
   - Mobile (375 px) responsive — Recharts `<ResponsiveContainer>`.

3. **Step 5.1c — E2E for the dashboard:**
   - New `tests/e2e/dashboard-flow.spec.ts`: signup → add 2 members (one expiring, one not) → dashboard shows tiles with correct counts → charts render without console errors.

Stop after each sub-step for review and overwrite this HANDOVER.md.

## Patterns to Reuse (validated through 5.0)

1. **Discriminated-union dialog** — `MemberFormDialog`, `PlanFormDialog`. Defined-keys-only patch on edit; no-change short-circuit.
2. **Live preview from form state** — derive a preview value on every render using the same helper the submit uses (`MemberFormDialog` plan expiry).
3. **Quick-pick chip row** — `PlanFormDialog`. Reuse for any form where common values dominate.
4. **Mocking `useToast`** — partial-mock `../../src/components/ui` so other primitives still render natively in JSDOM.
5. **`vi.useFakeTimers({ toFake: ['Date'] })`** — fakes Date only so `waitFor`'s setTimeout polling still works.
6. **Radix interactions in JSDOM tests** — `userEvent.setup()` for pointer events.
7. **RLS pattern for new tables** — enable + force RLS, then 4 policies all gated on `gym_id = public.current_gym_id()`.
8. **Cross-gym FK defense** — `enforce_member_plan_same_gym`-style trigger.
9. **Two-layer cross-tenant defense** — SELECT the related thing first AND use a BEFORE trigger backstop.
10. **Lib pattern** — camelCase input → snake_case row, validate at boundary.
11. **List page pattern** — optimistic mutators; single error path on parallel loads.
12. **E2e isolation against local Supabase** — RUN_ID-suffixed emails, gym names.
13. **Test hygiene: mock every lib the page touches.**
14. **Global formatters threaded via props (new in 5.0)** — UI components take `currencyCode` (and later `countryCode`) as required props. Pages read `auth.gym.currency` once and thread it. No utility reaches into auth context directly — keeps utils pure and testable.
15. **Column rename → regenerate types (new in 5.0)** — after any migration that adds/renames columns, run `npm run gen:types` immediately so TS catches stale references on the very next `npm test`.

## Known Open Items (Not Blocking)

- `<Table>` primitive lacks the `mobile="cards"` prop that DESIGN.md §9 claims. Defer until later UI passes.
- Legacy `src/components/Field.tsx` is still used by the auth pages. Polish; not in scope until Step 12.
- `assignPlan` and `unassignPlan` in `src/lib/members.ts` are still not used by any UI code. Reserved for programmatic use (cron jobs/migrations). Their tests still pass with the renamed `price` column because they don't touch price at all.
- `formatPhone` is in the utility library but no caller threads it yet — wire it into the MembersPage row rendering when polish lands in Step 12 (or sooner if dashboards display phone). Currently members.phone is rendered raw E.164.
- gyms.currency/country still default-on-insert; no signup-flow UI exposes them yet. Multi-currency onboarding is a Step 13 (multi-gym signup) concern.

## Context Pointers (open in order on resume)

1. **`HANDOVER.md` + `CLAUDE.md`** — workflow + project rules.
2. **`src/pages/DashboardPage.tsx`** — Step 5.1 primary edit target.
3. **`src/utils/members.ts`** — where `isExpiringInDays` belongs.
4. **`src/lib/members.ts`** — `listMembers` already returns everything needed for the KPI math; no new lib calls required.
5. **`tests/pages/DashboardPage.test.tsx`** — existing test scaffold to extend.
6. **`tests/utils/members.test.ts`** — existing predicate-test pattern to extend.
7. **`src/utils/formatters.ts`** — for when the dashboard renders revenue (`formatCurrency(total, auth.gym.currency)`).

## Open Decisions

- **Recharts vs. Visx vs. hand-rolled SVG.** Build Order step 5 says Recharts. Default to that; only reconsider if the bundle-size budget tightens. If Recharts pushes us past 200 KB gzipped, evaluate dynamic-import (`React.lazy`) so the dashboard chunk loads only on /dashboard, not on every page.
- **Where to compute "expiring in 7 days" — client or DB?** v1 client-side is fine (single `listMembers()` call, JS predicate). The DB-side view becomes worth it once a single gym has 10k+ members. Note this as a Step 6 (reminder cron) concern.
