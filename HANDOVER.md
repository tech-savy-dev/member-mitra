# HANDOVER

## Current Status

**Step 2.3 complete (uncommitted on top of `ff1da5f`)** — Members UI shipped end-to-end.

Suite: typecheck 0 · vitest **159/159** · e2e **18/18** · rls 25/25.

### What shipped this step

- `src/pages/MembersPage.tsx` — list page. Desktop `<Table>`, mobile `<ul>` cards, per-row kebab `<DropdownMenu>` → Edit / Delete. Loading skeleton, error+retry, empty state with CTA. Optimistic state: add → prepend, update → map, delete → filter.
- `src/components/members/MemberFormDialog.tsx` — unified create/edit. Discriminated union prop `mode: 'create' | 'edit'`. Edit mode builds a **patch with only changed keys** (defined-keys-only contract from the lib). No-op submit short-circuits to a neutral "No changes" toast.
- `src/components/members/MemberDeleteDialog.tsx` — confirm modal with `member.name` in title + `member.phone` in body. `not_found` is treated as effectively-deleted (drops row + warning toast) thanks to the lib's `count: 'exact'` from Step 2.2.
- `src/pages/DashboardPage.tsx` — "Active members" KPI wired via `listMembers()` + `computeMemberStatus()` (derived, not raw column, so dashboard agrees with the list immediately on plan lapse).
- `src/utils/date.ts` — `formatDateIN`, `daysFromToday`, `todayIN` (all parse `YYYY-MM-DD` manually to avoid the UTC→IST midnight-rollback trap).
- `src/utils/members.ts` — `computeMemberStatus(member)`: `paused` honored, past expiry → `expired`, else `active`.
- `tests/e2e/members-flow.spec.ts` — signup → add → edit → delete + cross-tenant isolation against local Supabase.
- `tests/e2e/members-screenshots.spec.ts` — dev-only (skipped in CI) 375 px screenshot capture for visual review. Outputs land in `tests/e2e/screenshots/members-{empty,add-dialog,loaded}-375.png`.
- Unit tests: `tests/utils/date.test.ts` (17), `tests/utils/members.test.ts` (6), `tests/pages/MembersPage.test.tsx` (10), `tests/components/members/MemberFormDialog.test.tsx` (15), `tests/components/members/MemberDeleteDialog.test.tsx` (6).

### Uncommitted files

```
 M src/pages/DashboardPage.tsx
 M src/pages/MembersPage.tsx
 M tests/pages/DashboardPage.test.tsx
?? src/components/members/{MemberFormDialog,MemberDeleteDialog}.tsx
?? src/utils/{date,members}.ts
?? tests/components/members/{MemberFormDialog,MemberDeleteDialog}.test.tsx
?? tests/e2e/{members-flow,members-screenshots}.spec.ts
?? tests/pages/MembersPage.test.tsx
?? tests/utils/{date,members}.test.ts
```

Suggested commit: `feat(members): list/add/edit/delete UI + dashboard KPI + e2e`.

## Next Steps

**Step 2.4 — Plans** (CLAUDE.md §12 build order step 3 = "Plans table + assign plan to member with expiry date calculation"). Mirrors the 2.1→2.3 cadence:

1. **2.4.1 — Plans DB layer.** Migration `0005_plans.sql`: `plans (id, gym_id, name, duration_days, price_inr, created_at, updated_at)` + RLS (4 policies scoped to `current_gym_id()`) + indexes. Add FK on `members.plan_id → plans(id) ON DELETE SET NULL`. Regenerate `src/types/database.ts`. Extend `tests/rls.sql` with cross-tenant Plans assertions (target ~35 total).
2. **2.4.2 — Plans lib.** `src/lib/plans.ts` mirroring `src/lib/members.ts`: `listPlans / createPlan / updatePlan / deletePlan` returning `PlansResult<T>`. Validate `duration_days > 0` and `price_inr >= 0`. `~+25` unit tests in `tests/lib/plans.test.ts` with the same thenable-builder Supabase mock pattern.
3. **2.4.3 — Plans UI.** `src/pages/PlansPage.tsx` (already a stub) + dialogs. **Reuse** the discriminated-union `MemberFormDialog` pattern → `PlanFormDialog` with `mode: 'create' | 'edit'`. Same kebab row actions.
4. **2.4.4 — Member–plan assignment.** Add plan picker (`<Select>`) to `MemberFormDialog`. When a plan is chosen, **auto-compute** `current_expiry_date = joined_on + duration_days` (server-side in `createMember`/`updateMember`? Or client-side then send the value? **Decision needed.** Server-side is safer — adds a DB trigger or computes in the lib). Update affected e2e + lib tests.

Stop after each sub-step for review (per saved feedback).

## Patterns to Reuse (Established Step 2.3)

1. **Discriminated-union dialog** — one component, `mode: 'create' | 'edit'`, diff-patch on edit. Copy `MemberFormDialog.tsx` structure verbatim for `PlanFormDialog`.
2. **Mocking `useToast`** — `vi.mock('../../src/components/ui', async () => { const actual = await vi.importActual<typeof import('../../src/components/ui')>('...'); return { ...actual, useToast: () => ({ toast: spy }) }; })`. Avoids needing a real `<ToastProvider>` in JSDOM.
3. **`vi.useFakeTimers({ toFake: ['Date'] })`** — fakes `Date` only so `waitFor`'s `setTimeout` polling still works. Required when a component reads "today" but the test also awaits async state.
4. **Radix interactions in JSDOM tests** use `userEvent.setup()` (pointer events), not `fireEvent.click`. `DropdownMenu`/`Tooltip`/`Popover`/`Select` triggers all need this.
5. **E2E text assertions on the Members page**: scope to `page.getByRole('list', { name: 'Members' })` to avoid strict-mode violations against the hidden desktop `<td>` (DOM-rendered via `hidden sm:block`) and the success toast (duplicates the text).
6. **Two-renderings-of-the-same-row** — desktop table + mobile cards both render every row. Means a button like `Actions for {name}` will match twice; use `.first()` or scope.

## Known Open Items (Not Blocking)

- `<Table>` primitive lacks the `mobile="cards"` prop that DESIGN.md §9 claims. We hand-roll the mobile card list. Either build the prop (DRY for Plans/Payments tables) or update DESIGN.md to drop the claim. Defer until Step 2.4 or later.
- Legacy `src/components/Field.tsx` is still used by the auth pages. New code uses the design-system `<Input>` + inline label. Migrating auth pages is polish; not in scope until Step 9.
- Dashboard KPIs 2–4 ("Expiring this week", "Monthly revenue", "Pending payments") are still `0` placeholders. "Expiring this week" is cheap to wire from members data once we want it; revenue/payments wait for Step 6's payments table.

## Context Pointers (open in order on resume)

1. **`HANDOVER.md` + `CLAUDE.md`** — workflow + project rules.
2. **`docs/DESIGN.md`** — UI primitives, palette, spacing. Read before any Plans UI work.
3. **`supabase/migrations/0004_members.sql`** — reference shape for the new `0005_plans.sql` (CHECK constraints, RLS pattern, indexes).
4. **`src/lib/members.ts`** + **`tests/lib/members.test.ts`** — reference shape for `src/lib/plans.ts` (Result type, error codes, Supabase chain mock pattern).
5. **`src/components/members/MemberFormDialog.tsx`** — the discriminated-union dialog to clone for plans.
6. **`src/pages/MembersPage.tsx`** — the list-page shape (loading/empty/error states, kebab actions, optimistic state update) to clone for `PlansPage.tsx`.
7. **`tests/e2e/members-flow.spec.ts`** — reference for a Plans CRUD e2e + cross-tenant isolation spec.
8. **`tests/rls.sql`** — extend with Plans assertions.

## Open Decision for Step 2.4.4

Expiry-date calculation when a plan is assigned: **server-side (DB trigger / lib computes from plan)** or **client-side (UI computes, lib accepts the value)**? Server-side keeps a single source of truth and prevents drift if plan.duration_days changes. Trade-off: more DB work, slightly more lib complexity. Recommend server-side via the lib (read plan, compute, write member) so the trigger doesn't get tangled with RLS.
