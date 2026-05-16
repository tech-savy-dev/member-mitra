# HANDOVER

## Current Status

**Step 2.4.4 complete (committed at `4612260`)** — Plan picker + server-side expiry math closes Build Order step 3.

Suite: typecheck 0 · vitest **275/275** · e2e **22/22** · rls **47/0**.

### Commits since last handover

```
4612260 feat(members): plan picker on form + plan column in list + e2e   # 2.4.4b
59b44f2 feat(members): addDays + assignPlan/unassignPlan lib             # 2.4.4a
f8d1123 docs: HANDOVER.md after step 2.4.3
7867a10 feat(plans): list page UI + INR formatter + e2e flow             # 2.4.3b
1043f81 feat(plans): PlanFormDialog + PlanDeleteDialog with 25 tests     # 2.4.3a
```

### What shipped this step

**2.4.4a — Lib + date helper:**
- `src/utils/date.ts` — new `addDays(date, days)` helper. Pure date math at UTC midnight (TZ-agnostic). Returns null for missing date, fractional days, or NaN so caller bugs surface early. 12 new unit tests covering month/year/leap-year boundaries and rejection cases.
- `src/lib/members.ts` —
  - New error code `plan_not_found` distinguishes "plan exists but RLS hides it / wrong gym" from `not_found` (member missing). The 0-row check on the plan SELECT is the lib-level companion to `enforce_member_plan_same_gym` from 2.4.1 — both close the same hole at different layers.
  - `assignPlan(memberId, planId)` — reads member.joined_on and plan.duration_days in parallel via `Promise.all`, computes expiry via `addDays`, writes `plan_id + current_expiry_date` in a single update. **Does NOT touch joined_on** — callers that want to also change joined_on use `updateMember` directly (which is what `MemberFormDialog` does; `assignPlan` is the convenience entry point for programmatic callers — future bulk re-plan, "extend membership by 1 plan period", cron jobs).
  - `unassignPlan(memberId)` — clears `plan_id` only. Leaves `current_expiry_date` intact to mirror the `ON DELETE SET NULL` semantics from `0005_plans.sql` (member keeps their remaining time even when their plan reference is dropped).
- 12 new lib tests covering happy path, month-boundary expiry, member-not-found, plan-not-found, RLS forbidden, network rejection, and the unassign-keeps-expiry contract.

**2.4.4b — UI integration:**
- `src/components/members/MemberFormDialog.tsx` —
  - New required prop `plans: Plan[]` (parent supplies it from its own list).
  - Plan `<Select>` below the joined-on field. Disabled with an explicit "No plans yet — add one from the Plans page" hint when `plans` is empty.
  - Live "Sets expiry to DD/MM/YYYY" preview using the same `addDays` helper assignPlan uses. Recomputes on every render — cheap, and avoids cache staleness if plans prop updates (e.g., another tab renamed a plan).
  - Submit (create) sends `planId + currentExpiryDate` inline in the createMember call (one round trip, not two).
  - Submit (edit) diff-patch logic:
    - Plan changed → `patch.planId` + recomputed `currentExpiryDate`
    - Joined-on changed while a plan is assigned → recomputed `currentExpiryDate`
    - Plan cleared (`planId = ''`) → `patch.planId = null`, `currentExpiryDate` left intact
- `src/pages/MembersPage.tsx` —
  - `load()` now does `Promise.all([listMembers(), listPlans()])`. Single error path: if either fails, surface that error message (partial-failure UX isn't worth the complexity).
  - `plansById` Map memoized for cheap O(1) lookup per row.
  - Desktop table: new "Plan" column between Phone and Joined (plan name when assigned, italic "No plan" when not, italic "Unknown plan" when `plan_id` doesn't match — RLS hidden or stale).
  - Mobile cards: plan rendered as a small indigo pill, with the expiry date alongside.
- Tests: +6 new MemberFormDialog cases (select rendering, live preview, create-with-plan payload, edit diff-patch for assign/change-joined-on/clear), +4 new MembersPage cases (plan column, unknown-plan fallback, dialog gets plans prop, error state when listPlans fails). Also fixed a hidden integration leak: `MembersPage.test.tsx` was running unmocked `listPlans` against the real local Supabase — now explicitly mocked.
- `tests/e2e/members-flow.spec.ts` — new third test "assigning a plan computes the expiry and shows plan name in the list". Computes `istTodayPlusDays(30)` to assert the exact expected expiry. E2e count: 22 (was 21).

## Next Steps

**Step 3 is fully shipped.** Build Order moves to **Step 4 — Dashboard wiring**.

CLAUDE.md §12 step 4: "Dashboard: active members, expiring in 7 days, monthly revenue". The current `DashboardPage` has all four KPI tiles but only "Active members" is wired (Step 2.3); the rest are `0` placeholders.

Recommended sub-steps:

1. **Step 4.1 — "Expiring this week" KPI.** Cheap to wire from members data:
   - `src/utils/members.ts` — add `isExpiringInDays(member, days, todayIST)` predicate. Use `daysFromToday(member.current_expiry_date)` so the math stays IST-correct. "Expiring this week" = `0 <= days <= 7`. Members with `status = 'paused'` or with `null` expiry don't count.
   - `src/pages/DashboardPage.tsx` — compute the count alongside the existing `computeMemberStatus` pass; populate the second KPI tile.
   - Tests: extend `tests/utils/members.test.ts` (~4 cases for boundary days, paused, null expiry) + `tests/pages/DashboardPage.test.tsx` (~2 cases).
   - E2e: extend `members-flow.spec.ts` (or a new `dashboard-flow.spec.ts`) — create a member with expiry in 3 days, assert the dashboard tile reads "1".

2. **Step 4.2 — "Active members trend / recent activity" hint copy.** Tiny win — replace the static descriptions on the first two KPIs with something derived from the loaded data ("3 added this week", "+2 vs last week"). Optional polish; skip if it's premature.

3. **Defer "Monthly revenue" and "Pending payments" KPIs until Step 6** (payments table doesn't exist yet — placeholders stay).

Stop after each sub-step for review.

## Patterns to Reuse (validated through 2.4.4)

1. **Discriminated-union dialog** — `MemberFormDialog`, `PlanFormDialog`. Defined-keys-only patch on edit; no-change short-circuit.
2. **Live preview from form state** (new in 2.4.4b) — derive a preview value on every render using the same helper the submit uses. Cheap and stays in sync; avoids any state coupling between the preview and the submit logic.
3. **Quick-pick chip row** — `PlanFormDialog`. Reuse for any form where common values dominate.
4. **Mocking `useToast`** — partial-mock `../../src/components/ui` so other primitives still render natively in JSDOM.
5. **`vi.useFakeTimers({ toFake: ['Date'] })`** — fakes Date only so `waitFor`'s setTimeout polling still works.
6. **Radix interactions in JSDOM tests** — `userEvent.setup()` for pointer events.
7. **RLS pattern for new tables** — enable + force RLS, then 4 policies all gated on `gym_id = public.current_gym_id()`.
8. **Cross-gym FK defense** — `enforce_member_plan_same_gym`-style trigger when a new FK could be guessed across tenants. Future FKs (`payments.member_id`, `payments.plan_id`) should copy this shape.
9. **Two-layer cross-tenant defense** (validated in 2.4.4a) — for any lib operation that takes both a member id and a "related thing" id (plan, future: invoice, reminder), the lib should SELECT the related thing first (RLS hides cross-gym rows) AND the DB should have a BEFORE trigger as backstop. The lib's 0-row check → `plan_not_found` is the friendly UX; the trigger is the integrity guarantee.
10. **Lib pattern** — camelCase input → snake_case row, validate at boundary, defined-keys-only update, `count: 'exact'` delete, exhaustive `mapPostgresError`.
11. **List page pattern** — `ListState` discriminated union; optimistic mutators (`handleCreated` prepends, `handleUpdated` maps, `handleDeleted` filters); single error path on parallel loads (`Promise.all` + first-failure wins).
12. **E2e isolation against local Supabase** — RUN_ID-suffixed emails, gym names, plan names, member phones. Two browser contexts for cross-tenant assertions. Per-context `attachConsoleSpy` asserts zero console errors/warnings.
13. **Test hygiene: mock every lib the page touches** (lesson from 2.4.4b) — when adding a new lib dependency to a page, audit existing page tests for unmocked imports that might silently hit the real local Supabase. Symptom: tests pass but only because RLS returns `[]` for anonymous reads.

## Known Open Items (Not Blocking)

- `<Table>` primitive lacks the `mobile="cards"` prop that DESIGN.md §9 claims. We hand-roll the mobile card list in both `MembersPage` and `PlansPage`. Defer until later UI passes.
- Legacy `src/components/Field.tsx` is still used by the auth pages. Polish; not in scope until Step 9.
- Dashboard KPIs 2–4 status: "Expiring this week" is Step 4.1's target; "Monthly revenue" + "Pending payments" wait for Step 6.
- `price_inr` is integer rupees, not paise. Razorpay payment lib in Step 6 multiplies by 100.
- `assignPlan` and `unassignPlan` are in the lib but **not yet used by any UI code** — the form does its own math inline. They're reserved for programmatic use. If/when they go unused for several more steps, consider removing them or moving them to a future `src/lib/admin.ts`.
- `CLAUDE.md` has uncommitted local changes (an "AGENT OPERATING INSTRUCTIONS" prelude). Not from this work — left untouched in the working tree.

## Context Pointers (open in order on resume)

1. **`HANDOVER.md` + `CLAUDE.md`** — workflow + project rules.
2. **`src/pages/DashboardPage.tsx`** + **`tests/pages/DashboardPage.test.tsx`** — Step 4.1's primary edit target. The existing "Active members" tile is the reference shape.
3. **`src/utils/members.ts`** + **`tests/utils/members.test.ts`** — extend with `isExpiringInDays`. Look at `computeMemberStatus` for the existing pattern.
4. **`src/utils/date.ts`** — use `daysFromToday` (already there) so expiry math stays IST-correct.
5. **`docs/DESIGN.md`** — only if adding new visual primitives to the dashboard.

## Open Decisions

- **assignPlan vs. form-inline computation.** Both paths use `addDays`. The form's inline path is one round trip (vs. assignPlan's two), and supports updating joined_on + plan_id simultaneously. assignPlan exists for callers that don't have plans pre-loaded (cron jobs, future bulk ops). If we ever build a "Renew membership" button on a member detail page, that's a natural assignPlan caller — single click, no form, lib handles the math.
