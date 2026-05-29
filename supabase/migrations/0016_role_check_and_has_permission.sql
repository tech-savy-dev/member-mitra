-- 0016_role_check_and_has_permission.sql
-- Step 14.3 — RBAC v1 server-side foundation.
--
-- Two changes, packaged together because they're useless apart:
--
--   1. Widen profiles.role CHECK from ('owner', 'staff') to
--      ('owner', 'manager', 'staff') so the invite flow (Step 14.6) can
--      persist a manager profile without a CHECK violation. The 0001
--      comment claimed "v1 only uses owner; staff is reserved" -- that
--      was the V1.1 plan in the original CLAUDE.md. The 2026-05-27 spec
--      update (CLAUDE.md §14) pulled three-role RBAC into V1.
--
--   2. has_permission(uid, key) Postgres function -- the server-side
--      mirror of src/lib/permissions.ts. CLAUDE.md §14.2 rule 4: every
--      role-gated RLS policy MUST call this function rather than reading
--      profiles.role directly. The role->keys matrix is duplicated here
--      because PL/pgSQL can't import a JS module; the keys MUST stay
--      byte-identical to the PERMISSIONS constants in TS. Drift is
--      caught at runtime by tests/lib/has_permission.sql.test (added in
--      Step 14.8) which runs the same matrix against both layers.
--
-- Why SECURITY DEFINER on has_permission:
--
--   The function reads profiles.role for the supplied UID -- under
--   SECURITY INVOKER, an RLS policy calling has_permission(auth.uid(), ...)
--   would recurse through profiles' own RLS to check itself. SECURITY
--   DEFINER short-circuits that recursion and lets the function read its
--   own profile row directly. It only returns a boolean -- no row data
--   leaks across tenants. search_path is pinned to public to keep the
--   function from being trojan-horsed via a user-controlled search_path.
--
-- Grants:
--
--   The function is granted to `authenticated` only (PUBLIC revoke).
--   Anonymous users have no role and no permissions; calling this from
--   an anon session is a no-op + a denial.

------------------------------------------------------------------------
-- 1. Widen the profiles.role CHECK to admit 'manager'.
------------------------------------------------------------------------
alter table public.profiles
  drop constraint if exists profiles_role_check;

alter table public.profiles
  add constraint profiles_role_check
  check (role in ('owner', 'manager', 'staff'));

comment on column public.profiles.role is
  'V1 RBAC role. Mirrors src/lib/permissions.ts Role union. ''owner'' is the gym creator; ''manager'' and ''staff'' join via the invite flow (Settings → Invite, owner-only).';

------------------------------------------------------------------------
-- 2. has_permission(uid, key) -- server-side enforcement primitive.
------------------------------------------------------------------------
create or replace function public.has_permission(p_uid uuid, p_key text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  -- A missing profile (user not yet provisioned, or stale UID) denies
  -- every permission. The hook does the same on the UI side.
  select role into v_role from public.profiles where id = p_uid;
  if v_role is null then
    return false;
  end if;

  -- Owner is the gym creator and superset role (CLAUDE.md §14.4) --
  -- every defined permission key returns true without enumeration.
  if v_role = 'owner' then
    return true;
  end if;

  -- Manager: trusted ops, never touches money. Keys mirrored from
  -- ROLE_PERMS.manager in src/lib/permissions.ts.
  if v_role = 'manager' then
    return p_key = any (array[
      'dashboard.viewMemberStats',
      'dashboard.viewExpiring',
      'members.view',
      'members.create',
      'members.edit',
      'members.delete',
      'members.bulkImport',
      'plans.view',
      'plans.edit',
      'reminders.view'
    ]);
  end if;

  -- Staff: front-desk cashier. Can collect cash + send links + view
  -- individual payment rows for receipt lookup, but NEVER rolls totals.
  -- Keys mirrored from ROLE_PERMS.staff in src/lib/permissions.ts.
  if v_role = 'staff' then
    return p_key = any (array[
      'dashboard.viewMemberStats',
      'dashboard.viewExpiring',
      'members.view',
      'members.create',
      'members.edit',
      'plans.view',
      'payments.viewRows',
      'payments.collectCash',
      'payments.sendLink',
      'reminders.view'
    ]);
  end if;

  -- Unknown role string (shouldn't happen with the CHECK above, but
  -- belt + suspenders) -- fail closed.
  return false;
end;
$$;

revoke all on function public.has_permission(uuid, text) from public;
grant execute on function public.has_permission(uuid, text) to authenticated;

comment on function public.has_permission(uuid, text) is
  'V1 RBAC enforcement primitive. Returns true if the profile identified by p_uid has the permission key p_key, false otherwise. Mirrors src/lib/permissions.ts ROLE_PERMS. RLS policies MUST call this rather than reading profiles.role directly (CLAUDE.md §14.2 rule 4).';
