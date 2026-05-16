# HANDOVER

## Current Status

**Step 2.4.3 complete (committed at `7867a10`)** — Plans page UI shipped end-to-end.

Suite: typecheck 0 · vitest **237/237** · e2e **21/21** · rls **47/0**.

### Commits since last handover

```
7867a10 feat(plans): list page UI + INR formatter + e2e flow         # 2.4.3b
1043f81 feat(plans): PlanFormDialog + PlanDeleteDialog with 25 tests # 2.4.3a
b418adb docs: HANDOVER.md after step 2.4.2
b222c6a feat(plans): typed CRUD lib + 38 unit tests                  # 2.4.2
ec44196 polish(sidebar): collapsible rail with logo-gradient tiles
186d7db feat(plans): db schema + RLS + members.plan_id FK + cross-gym trigger  # 2.4.1
```

### What shipped this step

**2.4.3a — Dialogs:**
- `src/components/plans/PlanFormDialog.tsx` — discriminated-union create/edit dialog mirroring `MemberFormDialog`. Three fields (name, durationDays, priceInr). Quick-pick chip row above the duration input for the four common gym plan lengths (Monthly/Quarterly/Half-yearly/Yearly); `aria-pressed` reads off `parseInt(durationDays)` so editing a plan with a matching duration auto-highlights and typing a custom value clears. Defined-keys-only patch on edit; no-change submit short-circuits to "No changes" toast. Lib errors surface in alert.
- `src/components/plans/PlanDeleteDialog.tsx` — mirrors `MemberDeleteDialog`. Title quotes plan name; description spells out the `ON DELETE SET NULL` contract from `0005_plans.sql` ("Members on this plan keep their current expiry date, but their plan will show as 'No plan'…") so the owner doesn't fear losing member data. `not_found` treated as effectively-deleted.
- 25 unit tests across the two dialog files.

**2.4.3b — Page + INR formatter + e2e:**
- `src/pages/PlansPage.tsx` — replaces the prior stub. Same shape as `MembersPage`: desktop `<Table>` (Name / Duration / Price / Created / Actions), mobile `<ul>` cards, per-row kebab `<DropdownMenu>` → Edit / Delete. Loading skeleton, error+retry, empty state with CTA. Optimistic state on create/update/delete.
- `src/utils/currency.ts` — `formatINR(rupees)` using `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })`. Produces `₹1,500` and `₹1,00,000` (lakh grouping) per CLAUDE.md §8. Returns `—` for non-finite input.
- `src/types/models.ts` already had `Plan / PlanInsert / PlanUpdate` from 2.4.2; no further changes.
- Route at `/plans` and `NAV_ITEMS` entry both pre-existed from the stub — no router or nav-config changes.
- 10 page-level tests (parallel to `MembersPage.test.tsx`) + 5 currency tests.
- `tests/e2e/plans-flow.spec.ts` — signup → add (with quick-pick) → edit (rename + change preset) → delete (incl. SET NULL reassurance copy assertion) + cross-tenant isolation across two browser contexts. RUN_ID-suffixed plan names so reruns don't trip the `(gym_id, name)` unique constraint.

## Next Steps

**Step 2.4.4 — Plan picker on the Members form + server-side expiry computation.** This is the last sub-step in 2.4 and closes the loop on CLAUDE.md §12 step 3 ("Plans table + assign plan to member with expiry date calculation").

1. Extend `src/lib/members.ts`:
   - `assignPlan(memberId: string, planId: string, joinedOn?: string): MembersResult<Member>` — reads the plan via the plans lib, computes `current_expiry_date = joined_on + plan.duration_days` (use the existing `src/utils/date.ts` helpers, **not** raw `Date` arithmetic — see the IST midnight-rollback trap noted in 2.3), writes `plan_id` + `current_expiry_date` in a single update. Avoid a DB trigger so it doesn't tangle with RLS or with `enforce_member_plan_same_gym` from 2.4.1.
   - `unassignPlan(memberId: string): MembersResult<Member>` — clears `plan_id` only; keeps `current_expiry_date` (mirrors the SET NULL semantics).
2. Add `<Select>` for plan in `MemberFormDialog.tsx` (Radix `<Select>` is already in `src/components/ui`). On create: passing `planId` to `createMember` should also pre-compute expiry (lib does it). On edit: changing `planId` triggers the same recompute.
3. Display the assigned plan name in the members list: a `Plan | null` lookup map keyed by `plan_id`. Consider denormalizing a `plan_name` column later if the join becomes expensive — for now, fetch plans once on `MembersPage` mount and look up locally.
4. Tests: update `tests/lib/members.test.ts` (~6 new), `tests/components/members/MemberFormDialog.test.tsx` (~3 new), `tests/pages/MembersPage.test.tsx` (~2 new for the plan column). E2e: extend `members-flow.spec.ts` with a "create member with assigned plan, expiry shows correctly" assertion.

After 2.4.4: Step 3 is fully shipped. Move to **Step 4 — Dashboard wiring** (the "Expiring this week" KPI is cheap to wire from members data; revenue/payments wait for Step 6).

Stop after each sub-step for review.

## Patterns to Reuse (Established Steps 2.3 → 2.4.3)

1. **Discriminated-union dialog** — one component, `mode: 'create' | 'edit'`, diff-patch on edit. `MemberFormDialog` and `PlanFormDialog` are the two reference implementations.
2. **Quick-pick chip row** (new in 2.4.3a) — preset buttons that set form state; `aria-pressed` derived from `parseInt(currentValue) === preset`. Custom values automatically deactivate all chips. Reuse for any form where common values dominate (e.g., reminder lead time, payment cycle).
3. **Mocking `useToast`** — `vi.mock('../../src/components/ui', async () => { const actual = await vi.importActual<typeof import('...')>('...'); return { ...actual, useToast: () => ({ toast: spy }) }; })`. Avoids needing a real `<ToastProvider>` in JSDOM.
4. **`vi.useFakeTimers({ toFake: ['Date'] })`** — fakes `Date` only so `waitFor`'s `setTimeout` polling still works.
5. **Radix interactions in JSDOM tests** — `userEvent.setup()` (pointer events), not `fireEvent.click`.
6. **RLS pattern for new tables** — `enable` + `force` RLS, then 4 policies all gated on `gym_id = public.current_gym_id()`. The `select` policy doubles as the cross-tenant defense for any future trigger.
7. **Cross-gym FK defense** — when a future table adds an FK that could be guessed across tenants (e.g. `payments.plan_id`, `payments.member_id`), copy the `enforce_member_plan_same_gym` shape: BEFORE trigger, SECURITY INVOKER, single `select gym_id from target where id = new.fk_id` under the caller's RLS.
8. **Lib pattern** — camelCase input → snake_case row, validate at the lib boundary before the round-trip, defined-keys-only patch on update, `count: 'exact'` on delete, exhaustive Postgres error mapping with `mapPostgresError(code, message)` falling back to `unknown`.
9. **List page pattern** — `ListState` discriminated union `{ kind: 'loading' | 'loaded' | 'error' }`, optimistic state mutators (`handleCreated` prepends, `handleUpdated` maps, `handleDeleted` filters), refetch on retry. `MembersPage` and `PlansPage` are the two references.
10. **E2e isolation against local Supabase** — RUN_ID-suffixed emails, gym names, and any unique-constrained fields (member phones, plan names). Two browser contexts for cross-tenant assertions; per-context `attachConsoleSpy` asserts zero console errors/warnings.

## Known Open Items (Not Blocking)

- `<Table>` primitive lacks the `mobile="cards"` prop that DESIGN.md §9 claims. We hand-roll the mobile card list in both `MembersPage` and `PlansPage`. Defer until later UI passes (or refactor the duplication into a `<ListPage>` shell when a third user shows up).
- Legacy `src/components/Field.tsx` is still used by the auth pages. Migrating to design-system `<Input>` is polish; not in scope until Step 9.
- Dashboard KPIs 2–4 ("Expiring this week", "Monthly revenue", "Pending payments") are still `0` placeholders. "Expiring this week" is cheap to wire from members data once we want it; revenue/payments wait for Step 6's payments table.
- `price_inr` is integer **rupees**, not paise. Razorpay charges in paise — the payment lib in Step 6 will multiply by 100.
- Plans list shows plan creation date in the desktop "Created" column. If gyms accumulate many plans, consider sorting by name or by a manual `display_order` column instead of `created_at desc`. Defer until a real customer complains.

## Context Pointers (open in order on resume)

1. **`HANDOVER.md` + `CLAUDE.md`** — workflow + project rules.
2. **`src/lib/members.ts`** + **`src/lib/plans.ts`** — reference for the `assignPlan` / `unassignPlan` work in 2.4.4. Note the lib already has `updateMember` — `assignPlan` could be a thin wrapper that fetches the plan, computes the date, and calls `updateMember`.
3. **`src/components/members/MemberFormDialog.tsx`** — the file 2.4.4 modifies. Plan select goes between the email and joined-on fields; recompute on plan change OR on joined-on change.
4. **`src/utils/date.ts`** — `formatDateIN`, `daysFromToday`, `todayIN`. The expiry math in 2.4.4 should use these so it stays IST-correct (the file has comments about the UTC→IST midnight-rollback trap).
5. **`docs/DESIGN.md`** — read before any further UI work.

## Open Decision Carried Forward (for Step 2.4.4)

Expiry-date calculation on plan assignment: **server-side via the lib** (read plan, compute `joined_on + duration_days`, write member in one update) is the recommended path. Avoid a DB trigger so it doesn't tangle with RLS or with the `enforce_member_plan_same_gym` trigger from 2.4.1.
