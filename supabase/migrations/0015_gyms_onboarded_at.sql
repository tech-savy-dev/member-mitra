-- 0015_gyms_onboarded_at.sql
-- Step 13.2 schema: add gyms.onboarded_at so the app can route new signups
-- through the first-run onboarding wizard exactly once.
-- See CLAUDE.md sec. 12 (Build Order step 13) and HANDOVER.md sub-step 13.1
-- for the locked spec.
--
-- Who reads this column:
--   * src/hooks/useOnboardingStatus.ts -- returns { needsOnboarding } based
--     on the row currently held in <AuthProvider>. NULL means the wizard has
--     not been finished yet.
--   * src/components/ProtectedRoute.tsx (next, sub-step 13.3) -- redirects
--     authed users to /onboarding while onboarded_at IS NULL.
--   * src/lib/gym.ts#markGymOnboarded -- writes the timestamp exactly once
--     when the wizard's "Done" step (or "Skip setup") fires.
--
-- Why nullable (not NOT NULL with a sentinel):
--   1. The semantic the code needs is "has the owner been through the
--      wizard?" -- a tri-valued sentinel would force the helper and the hook
--      to compare against a magic string. NULL is the natural absence value
--      for a one-shot timestamp.
--   2. New rows inserted by the 0003_signup_trigger.sql come in NULL by
--      default, which is exactly the "show the wizard" state. No trigger
--      edit required.
--   3. Backfilling existing gyms to now() (below) covers the only deployed
--      tenants (dev + the user's own gym); they never see the wizard, per
--      the locked spec (decision D4 in 13.1).
--
-- Why no index:
--   Reads are always keyed by the caller's gym_id, already covered by the
--   gyms primary-key btree. There's never a "select * where onboarded_at
--   IS NULL" scan -- the hook reads one row out of the AuthProvider cache,
--   never the table. Adding a partial index would be dead weight.
--
-- RLS:
--   No new policy. onboarded_at lives on gyms and inherits the existing
--   per-row policy from 0002_rls_policies.sql (gym_id = profile.gym_id).
--   markGymOnboarded() writes through the standard authenticated client,
--   so a foreign-gym update returns 42501 → 'forbidden'.

alter table public.gyms
  add column onboarded_at timestamptz null;

comment on column public.gyms.onboarded_at is
  'Set when the owner completes (or skips) the onboarding wizard (Step 13). NULL means the wizard has not been finished yet -- the app routes such gyms to /onboarding on every page load. Written exactly once by src/lib/gym.ts#markGymOnboarded; subsequent calls are no-ops.';

-- Backfill all existing rows so the wizard does not re-trigger for gyms
-- that signed up before Step 13 shipped (decision D4 in HANDOVER 13.1).
-- Idempotent: re-running the migration leaves already-set rows alone.
update public.gyms
   set onboarded_at = now()
 where onboarded_at is null;
