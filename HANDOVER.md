# HANDOVER

## Current Status

Step 2.2 complete (uncommitted on top of `c03d5ff`) — Members data layer shipped:

- `src/types/models.ts`: added `Member`, `MemberInsert`, `MemberUpdate` aliases from the generated `Database` shape, plus a narrowed `MemberStatus` literal union (`'active' | 'expired' | 'paused'`) that mirrors the DB CHECK constraint (the generated `Row.status` is just `string`).
- `src/lib/members.ts`: typed CRUD wrappers returning `MembersResult<T>` (mirrors `src/lib/auth.ts`):
  - `listMembers()` → `created_at desc`, RLS scopes to caller's gym.
  - `createMember(input)` → validates → normalizes phone → inserts. Caller passes `gymId`; RLS rejects mismatches.
  - `updateMember(id, patch)` → only sends *defined* keys (no accidental null-outs); empty patch → `missing_field`.
  - `deleteMember(id)` → uses `{ count: 'exact' }` so `count === 0` surfaces as `not_found` (covers wrong id + RLS-hidden rows uniformly).
  - Exported `normalizePhone(raw)` helper: strips `\s\-().`, accepts `+91XXXXXXXXXX` / `91XXXXXXXXXX` / `0XXXXXXXXXX` / bare 10 digits → canonical `+91XXXXXXXXXX`, else `null`. **Re-use this in the 2.3 UI form** instead of duplicating the regex.
  - Error codes: `missing_field | invalid_phone | invalid_email | invalid_status | phone_already_used | not_found | forbidden | network | unknown`. Postgres `23505` → `phone_already_used`, `42501` / "row-level security" message → `forbidden`, `PGRST116` → `not_found`.
- `tests/lib/members.test.ts`: **48 unit tests** with mocked Supabase (thenable-builder pattern — one builder mocks all four chain shapes via `then` for list/delete chains and `single` for insert/update chains). Covers every CLAUDE.md §5.1 category — happy path, empty state, error mapping, edge cases (10 phone-normalize variants incl. rejection cases, email shape, whitespace trim, defined-keys-only update payload, explicit `null` email clear, non-Error throws, fetch failure → `network`).

Suite: typecheck 0, vitest **102 / 102** (was 54, +48 new), e2e 16/16, rls 25/25.

**Uncommitted files** — `git status` shows:
```
 M src/types/models.ts
?? src/lib/members.ts
?? tests/lib/members.test.ts
```
Suggested commit message: `feat(members): typed CRUD lib + 48 unit tests`.

## Next Steps

**Step 2.3 — Members UI.** This is the first UI that consumes `src/lib/members.ts`. Read `docs/DESIGN.md` *before* placing any pixels; primitives live in `src/components/ui` (Radix + cva). One logical step, but it has clear sub-tasks worth pausing between (per the user's `feedback_step_by_step_review.md` preference):

1. **Members list page** — `src/pages/MembersPage.tsx` wired into the existing AppShell route. Table columns: name, phone, current expiry, status pill. Empty state ("No members yet — add your first one"). Loading + error states using the lib's `MembersResult`. Mobile breakpoint: collapse to a card list (375 px viewport mandatory — CLAUDE.md §9).
2. **Add Member dialog** — Radix Dialog + cva form primitives. Fields: name, phone (use `inputMode="tel"`, normalize via `normalizePhone` from the lib on blur for live feedback), email (optional), joined_on (defaults to today, DD/MM/YYYY display, store ISO). Wire to `createMember`; surface the typed error codes as friendly messages.
3. **Edit Member dialog** — same form, pre-filled. Wire to `updateMember`. Confirm only changed fields are sent (rely on `defined-keys-only` behavior already in the lib).
4. **Delete confirmation** — Radix AlertDialog. Wire to `deleteMember`. On `not_found` → toast + refresh list (someone else likely deleted it).
5. **Dashboard "active members" KPI wired** — replace the placeholder count on `DashboardPage` with a `listMembers()` call filtered to `status === 'active'`. (Cheap client-side filter; the heavier `count(*)` query lands when we paginate.)
6. **Tests**:
   - Vitest component tests for MembersPage (empty state, loaded state, error state) following the `DashboardPage.test.tsx` pattern.
   - Vitest tests for the add/edit dialog form (validation surfaces, success closes dialog, error keeps it open).
   - Playwright e2e against local Supabase: signup → add a member → it appears in the list → edit it → delete it. Add a **cross-tenant isolation** e2e (mirror the one in `tests/e2e/auth-flow.spec.ts:119` — two contexts, two gyms, member added in Gym A must not appear in Gym B).
   - **Manual 375 px browser pass is mandatory** — CLAUDE.md §11 Definition of Done. Don't skip.

Stop after 2.3 for review before 2.4 (Plans table).

## Context Pointers

When you resume, open these in order:

1. `HANDOVER.md` (this file) and `CLAUDE.md` — workflow + project rules.
2. `docs/DESIGN.md` — **read fully before any UI work**. Indigo+Saffron palette, 4/8 px grid, 8/12/16 radii, Inter 400/500/600 only.
3. `src/lib/members.ts` — the CRUD lib the new UI must consume. Note exported `normalizePhone` and the error code enum.
4. `src/types/models.ts` — `Member`, `MemberInsert`, `MemberUpdate`, `MemberStatus`.
5. `src/pages/DashboardPage.tsx` + `tests/pages/DashboardPage.test.tsx` — reference shape for a route-level page + its tests.
6. `src/components/ui/` — Radix + cva primitives. Re-use; never inline a button or input.
7. `tests/e2e/auth-flow.spec.ts` — reference for an e2e test against local Supabase, including the cross-tenant pattern at line 119 to mirror for members.
8. `tests/lib/members.test.ts` — reference for the thenable-builder Supabase mock pattern if you need it elsewhere.
9. `supabase/migrations/0004_members.sql` — for the CHECK constraints the UI must respect (phone regex, status enum). The lib already enforces these; the UI just needs friendly inline messages mapped from `MembersError.code`.

## Open Question for Step 2.3

The lib's `createMember` requires the caller to pass `gymId` (the lib is "dumb CRUD"). In 2.3, the cleanest source is the logged-in user's profile. Check how the dashboard currently reads the profile — there's likely an existing hook (`useProfile` / `useAuth` or similar in `src/hooks/`) the members page should reuse. If not, this is the moment to add one rather than re-fetching profile data in every member action.
