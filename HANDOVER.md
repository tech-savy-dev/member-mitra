# HANDOVER

## Current Status

Step 2.1 complete (commit `595b374`) — Members DB layer shipped:

- `supabase/migrations/0004_members.sql`: `members` table per CLAUDE.md §4 (gym_id FK cascade, +91 phone CHECK, status enum, unique `(gym_id, phone)`, 3 query indexes, generic `handle_updated_at()` trigger function + trigger).
- Forced RLS with 4 policies (SELECT/INSERT/UPDATE/DELETE) all scoped to `current_gym_id()`.
- `tests/rls.sql` extended to **25 assertions** (was 11) — all PASS. Covers cross-tenant SELECT/UPDATE/DELETE/INSERT denial, same-phone-different-gym allowance, dup-phone-same-gym rejection, phone CHECK format.
- `src/types/database.ts` regenerated (284 lines) — includes `members` Row/Insert/Update.
- `.claudeignore` created (node_modules, dist, build, .git, coverage, .supabase, playwright-report, test-results, package-lock.json, tests/e2e/screenshots).
- `scripts/gen-types.sh` patched to prepend `~/.local/bin` so npm-invoked runs find the Supabase CLI.

Suite: typecheck 0, vitest 54/54, e2e 16/16, rls 25/25.

## Next Steps

**Step 2.2 — Members data layer (no UI yet).** One logical step:

1. `src/lib/members.ts` — typed CRUD wrappers returning `Result<T, MembersError>`:
   - `listMembers()` → ordered by `created_at desc` (paginate later)
   - `createMember(input)` → validates phone normalization (`9820014523` → `+919820014523`), name trim, email shape; maps Supabase errors (unique-violation → `phone_already_used`)
   - `updateMember(id, patch)`
   - `deleteMember(id)`
2. `src/types/models.ts` — add `Member` and `MemberInsert` aliases from generated `Database` shape.
3. `tests/lib/members.test.ts` — unit tests with mocked Supabase, every §5.1 category:
   - happy path each verb, phone normalization, email shape rejection, name-required, error mapping.
4. Stop here; UI lands in 2.3.

The UI (Members list table, add/edit/delete dialogs, dashboard "active members" KPI wired) is step 2.3+ and will use `src/lib/members.ts` from 2.2.

## Context Pointers

When you resume, open these in order:

1. `HANDOVER.md` (this file) and `CLAUDE.md` — workflow + project rules.
2. `docs/DESIGN.md` — for component patterns when 2.3 hits.
3. `src/types/database.ts` — for the auto-generated `members` shape (lines ~80–110).
4. `src/lib/auth.ts` — the reference shape for `Result<T, AuthError>` to mirror in `src/lib/members.ts`.
5. `src/lib/supabase.ts` — singleton client to import from.
6. `tests/lib/auth.test.ts` — reference for the `vi.hoisted` Supabase mock pattern to mirror in `tests/lib/members.test.ts`.
7. `supabase/migrations/0004_members.sql` — for the constraints the lib must respect (phone regex, unique-per-gym, status enum).
