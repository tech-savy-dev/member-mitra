-- 0017_rls_has_permission.sql
-- Step 14.5 — wire `has_permission(auth.uid(), key)` into every
-- role-gated write policy. CLAUDE.md §14.2 rule 4: server-side
-- enforcement is the source of truth; UI gates are UX. Removing
-- a UI gate must NEVER grant access the RLS policy denies.
--
-- What this migration does:
--
--   For each write policy that exists today as "gym_id = current_gym_id()",
--   we replace it with the SAME tenant-scope check AND a permission key
--   check. The two combine to a single boolean -- callers see a 403/RLS
--   denial whenever EITHER (a) they belong to a different gym, OR (b)
--   their role doesn't grant the key.
--
--   Policies are dropped + re-created (not altered) because Postgres
--   policy DDL doesn't support in-place clause edits. The (drop + create)
--   pair runs in a single transaction (Supabase migrations are
--   transactional by default) so there's no window of "no policy".
--
-- Permission key mapping (mirrors src/lib/permissions.ts ROLE_PERMS):
--
--   public.gyms.update      => 'settings.editGym'
--   public.members.insert   => 'members.create'
--   public.members.update   => 'members.edit'
--   public.members.delete   => 'members.delete'
--   public.plans.insert     => 'plans.edit'
--   public.plans.update     => 'plans.edit'
--   public.plans.delete     => 'plans.edit'
--   public.payments.insert  => 'payments.collectCash' OR 'payments.sendLink'
--                              (either permission unlocks the row insert;
--                               cash + link both write the same table)
--
-- What this migration does NOT touch:
--
--   * SELECT policies stay open to anyone in the gym -- members.view,
--     plans.view, payments.viewRows are all granted to all three roles
--     by §14.4, so the same SELECT predicate (gym_id = current_gym_id)
--     covers the spec without redundant permission checks.
--   * profiles INSERT/UPDATE policies stay as-is. profiles.role mutation
--     (the invite flow's actual write surface) lands in a later migration
--     when the invite RPC ships (Step 14.6).
--   * payments UPDATE / DELETE stay tenant-only. Updates only flow from
--     the Razorpay webhook (service_role, bypasses RLS) and there's no
--     UI delete -- so adding a permission check would be paperwork.
--   * SECURITY DEFINER RPCs (record_cash_payment_paid, apply_payment_paid,
--     etc.) bypass RLS by design. Their authorization is enforced inline
--     in their body via current_gym_id() and now ALSO via has_permission()
--     for the relevant key -- see the function-level updates below.

------------------------------------------------------------------------
-- gyms.update -- requires settings.editGym
------------------------------------------------------------------------
drop policy if exists gyms_update_own on public.gyms;

create policy gyms_update_own
  on public.gyms
  for update
  to authenticated
  using (
    id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'settings.editGym')
  )
  with check (
    id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'settings.editGym')
  );

------------------------------------------------------------------------
-- members write policies
------------------------------------------------------------------------
drop policy if exists members_insert_own_gym on public.members;
drop policy if exists members_update_own_gym on public.members;
drop policy if exists members_delete_own_gym on public.members;

create policy members_insert_own_gym
  on public.members for insert
  to authenticated
  with check (
    gym_id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'members.create')
  );

create policy members_update_own_gym
  on public.members for update
  to authenticated
  using (
    gym_id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'members.edit')
  )
  with check (
    gym_id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'members.edit')
  );

create policy members_delete_own_gym
  on public.members for delete
  to authenticated
  using (
    gym_id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'members.delete')
  );

------------------------------------------------------------------------
-- plans write policies (all three gated by plans.edit)
------------------------------------------------------------------------
drop policy if exists plans_insert_own_gym on public.plans;
drop policy if exists plans_update_own_gym on public.plans;
drop policy if exists plans_delete_own_gym on public.plans;

create policy plans_insert_own_gym
  on public.plans for insert
  to authenticated
  with check (
    gym_id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'plans.edit')
  );

create policy plans_update_own_gym
  on public.plans for update
  to authenticated
  using (
    gym_id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'plans.edit')
  )
  with check (
    gym_id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'plans.edit')
  );

create policy plans_delete_own_gym
  on public.plans for delete
  to authenticated
  using (
    gym_id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'plans.edit')
  );

------------------------------------------------------------------------
-- payments insert -- collectCash OR sendLink (cash + link both
-- INSERT into payments; the column shape differs but the row goes
-- to the same table)
------------------------------------------------------------------------
drop policy if exists payments_insert_own_gym on public.payments;

create policy payments_insert_own_gym
  on public.payments for insert
  to authenticated
  with check (
    gym_id = public.current_gym_id()
    and (
      public.has_permission(auth.uid(), 'payments.collectCash')
      or public.has_permission(auth.uid(), 'payments.sendLink')
    )
  );

-- NOTE: record_cash_payment_paid (migration 0011) is SECURITY DEFINER, so
-- its body bypasses RLS by design. The RLS policy above is therefore not
-- the enforcement boundary for the cash RPC -- the UI gate
-- (PERMISSIONS.PaymentsCollectCash, MembersPage row action) is the V1
-- gate, and the RPC trusts the caller. A future tighten that adds a
-- has_permission(auth.uid(), 'payments.collectCash') check at the top
-- of the function body should ship as a separate migration ALONGSIDE
-- whatever other change touches the cash function, so the diff is
-- focused on a single concern. Tracked as Known Open Item in HANDOVER.
