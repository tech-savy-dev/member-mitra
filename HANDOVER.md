# HANDOVER

## Current Status

**Step 2.4.2 complete (committed at `b222c6a`)** — Plans typed CRUD lib shipped.

Suite: typecheck 0 · vitest **197/197** · e2e **19/19** · rls **47/0**.

### Commits since last handover

```
b222c6a feat(plans): typed CRUD lib + 38 unit tests          # 2.4.2
ec44196 polish(sidebar): collapsible rail with logo-gradient tiles
186d7db feat(plans): db schema + RLS + members.plan_id FK + cross-gym trigger  # 2.4.1
bccf43a docs: HANDOVER.md after step 2.3
```

### What shipped this step (2.4.2)

- `src/lib/plans.ts` — `listPlans / createPlan / updatePlan / deletePlan`. Same `Result<T, PlansError>` discriminated union as `src/lib/members.ts`, same `mapPostgresError` shape, same defined-keys-only patch contract, same `count: 'exact'` delete (so `not_found` covers both wrong-id and RLS-hidden rows).
- Lib-boundary validation: `name` trimmed + non-empty, `durationDays` integer > 0, `priceInr` integer ≥ 0 (free trial allowed; `Number.isInteger` rejects NaN/fractional before the round-trip).
- `23505` maps to `name_already_used` (plans only have one unique constraint — `(gym_id, name)` — so the specific message is safe; mirrors how members maps 23505 to `phone_already_used`).
- `src/types/models.ts` — added `Plan / PlanInsert / PlanUpdate` aliases parallel to the `Member` block.
- `tests/lib/plans.test.ts` — 38 tests using the same thenable-builder Supabase mock pattern as `tests/lib/members.test.ts`. Coverage: list (5), create validation (10 — incl. NaN, fractional, zero/negative, free-trial happy path), create happy (4), create error mapping (4), update (10), delete (5).

### What shipped on the side this step

- `polish(sidebar)` (commit `ec44196`) — pre-existing untracked change that I picked up and finished. Sidebar now collapses to a 72 px icon rail (state persisted to `localStorage`), each nav tile mirrors the logo's indigo gradient when active, idle hover flashes a saffron icon stroke for warm anticipation. No behavioral change to navigation; mobile drawer untouched. App-shell e2e still passes.

## Next Steps

**Step 2.4.3 — Plans page UI.** Per the build order in CLAUDE.md §12 step 3 ("Plans table + assign plan to member with expiry date calculation"):

1. Create `src/pages/PlansPage.tsx` cloned from `src/pages/MembersPage.tsx`:
   - List of plans (desktop `<Table>`, mobile `<ul>` cards), kebab `<DropdownMenu>` → Edit / Delete per row.
   - Loading skeleton, error+retry, empty state with "Add your first plan" CTA.
   - Optimistic state: add → prepend, update → map, delete → filter (mirrors MembersPage).
2. Create `src/components/plans/PlanFormDialog.tsx` cloned from `MemberFormDialog.tsx`:
   - Discriminated union `mode: 'create' | 'edit'`.
   - Edit builds a patch with **only changed keys** (defined-keys-only contract).
   - Number inputs: `inputMode="numeric"` for `durationDays` and `priceInr`. Display price with `₹` prefix.
   - Quick-pick buttons for common durations: Monthly (30), Quarterly (90), Half-yearly (180), Yearly (365). Custom still allowed.
3. Create `src/components/plans/PlanDeleteDialog.tsx` mirroring `MemberDeleteDialog.tsx`:
   - Title quotes plan name; body mentions that members on this plan keep their current expiry date but lose the plan reference (matches the `ON DELETE SET NULL` from 0005_plans.sql).
   - `not_found` treated as effectively-deleted, like the members dialog.
4. Wire route — add `/plans` to the router and the `NAV_ITEMS` config (already has the slot; check `src/components/layout/nav-config.tsx`).
5. Tests: `tests/pages/PlansPage.test.tsx` + `tests/components/plans/PlanFormDialog.test.tsx` + `tests/components/plans/PlanDeleteDialog.test.tsx`. Mock `useToast` per the established pattern (see `tests/components/members/MemberFormDialog.test.tsx`).
6. E2e: extend `tests/e2e/members-flow.spec.ts` or add `tests/e2e/plans-flow.spec.ts` — signup → add plan → edit → delete + cross-tenant isolation.

After 2.4.3: 2.4.4 (plan picker on members + server-side expiry computation via the lib).

Stop after each sub-step for review.

## Patterns to Reuse (Established Step 2.3, validated again in 2.4.1 + 2.4.2)

1. **Discriminated-union dialog** — one component, `mode: 'create' | 'edit'`, diff-patch on edit. Copy `MemberFormDialog.tsx` structure verbatim for `PlanFormDialog`.
2. **Mocking `useToast`** — `vi.mock('../../src/components/ui', async () => { const actual = await vi.importActual<typeof import('...')>('...'); return { ...actual, useToast: () => ({ toast: spy }) }; })`. Avoids needing a real `<ToastProvider>` in JSDOM.
3. **`vi.useFakeTimers({ toFake: ['Date'] })`** — fakes `Date` only so `waitFor`'s `setTimeout` polling still works.
4. **Radix interactions in JSDOM tests** — `userEvent.setup()` (pointer events), not `fireEvent.click`.
5. **RLS pattern for new tables** (validated on `0005_plans.sql`): `enable` + `force` RLS, then 4 policies all gated on `gym_id = public.current_gym_id()`. The `select` policy doubles as the cross-tenant defense for any future trigger that needs "is this row visible to the caller?" (see `enforce_member_plan_same_gym`).
6. **Cross-gym FK defense** — when a future table adds an FK that could be guessed across tenants (e.g. `payments.plan_id`, `payments.member_id`), copy the `enforce_member_plan_same_gym` shape: BEFORE trigger, SECURITY INVOKER, single `select gym_id from target where id = new.fk_id` under the caller's RLS.
7. **Lib pattern** (validated on `src/lib/plans.ts`): camelCase input → snake_case row, validate at the lib boundary before the round-trip, defined-keys-only patch on update, `count: 'exact'` on delete, exhaustive Postgres error mapping with `mapPostgresError(code, message)` falling back to `unknown`.

## Known Open Items (Not Blocking)

- `<Table>` primitive lacks the `mobile="cards"` prop that DESIGN.md §9 claims. We hand-roll the mobile card list. Defer until later UI passes.
- Legacy `src/components/Field.tsx` is still used by the auth pages. Migrating to design-system `<Input>` is polish; not in scope until Step 9.
- Dashboard KPIs 2–4 ("Expiring this week", "Monthly revenue", "Pending payments") are still `0` placeholders. "Expiring this week" is cheap to wire from members data once we want it; revenue/payments wait for Step 6's payments table.
- `price_inr` is stored as integer **rupees**, not paise. Razorpay charges in paise — the payment lib in Step 6 will multiply by 100. If we ever need fractional INR pricing, migrate to integer paise (×100) rather than `numeric` — keeps math integer-clean. The lib in 2.4.2 enforces integer at the boundary so caller bugs surface early.

## Context Pointers (open in order on resume)

1. **`HANDOVER.md` + `CLAUDE.md`** — workflow + project rules.
2. **`src/pages/MembersPage.tsx`** + **`src/components/members/MemberFormDialog.tsx`** + **`src/components/members/MemberDeleteDialog.tsx`** — reference shape for `PlansPage.tsx` and the two dialogs in 2.4.3.
3. **`src/lib/plans.ts`** — the lib the page will call. Note `CreatePlanInput` / `UpdatePlanPatch` are camelCase (`durationDays`, `priceInr`) — mirror that in form state.
4. **`src/components/layout/nav-config.tsx`** — add a `Plans` entry here so the new sidebar (collapsed and expanded) picks it up automatically.
5. **`docs/DESIGN.md`** — read before UI work in 2.4.3 (palette, primitives, spacing, the new tile language used by Sidebar).

## Open Decision Carried Forward (for Step 2.4.4)

Expiry-date calculation on plan assignment: **server-side via the lib** (read plan, compute `joined_on + duration_days`, write member) is still the recommended path. Avoid a DB trigger so it doesn't tangle with RLS or with the `enforce_member_plan_same_gym` trigger from 2.4.1.
