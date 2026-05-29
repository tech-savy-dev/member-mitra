-- 0020_profiles_team_policies.sql
-- Step 14.6 — broaden profiles policies so owners can manage their
-- gym's team. Current policies (0002) scoped to id = auth.uid() --
-- great for "edit my own name", useless for "manage my staff".
--
-- Three additions:
--
--   1. SELECT: every authenticated user in a gym sees every profile
--      in that gym (not just their own). Needed for the Settings →
--      Team list. The DEFAULT SELECT policy (id = auth.uid()) is
--      kept so a profile row without a gym (edge case) still
--      resolves for self.
--
--   2. UPDATE (team role change): owners with settings.inviteUsers
--      can change the role of OTHER profiles in their gym. The
--      last-owner trigger (0018) still blocks demoting the only
--      owner. The existing "id = auth.uid()" update policy stays --
--      a profile can always edit its own full_name regardless of
--      role.
--
--   3. DELETE (remove teammate): owners with settings.inviteUsers
--      can delete OTHER profiles in their gym (cannot delete self
--      via this policy -- prevents accidental self-eviction). The
--      cascade from auth.users DELETE is unaffected.
--
-- All three reference `has_permission(auth.uid(), 'settings.inviteUsers')`
-- so a future role reassignment (V1.1 configurable RBAC) flips
-- access without a policy rewrite.

-- 1. Add a second SELECT policy so the existing "own profile" path
--    stays as a fast path. PostgreSQL OR's all matching SELECT
--    policies, so this is purely additive.
drop policy if exists profiles_select_same_gym on public.profiles;

create policy profiles_select_same_gym
  on public.profiles
  for select
  to authenticated
  using (
    gym_id = public.current_gym_id()
  );

-- 2. Team role change. Limited to settings.inviteUsers grantees AND
--    the target must be in the same gym. NEVER lets you edit a
--    profile outside your gym -- the gym_id check is non-negotiable.
drop policy if exists profiles_update_team on public.profiles;

create policy profiles_update_team
  on public.profiles
  for update
  to authenticated
  using (
    gym_id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'settings.inviteUsers')
  )
  with check (
    gym_id = public.current_gym_id()
    and public.has_permission(auth.uid(), 'settings.inviteUsers')
  );

-- 3. Remove teammate. settings.inviteUsers + same-gym + cannot
--    self-delete via this policy (id <> auth.uid()). The last-owner
--    trigger (0018) is the final invariant guard against killing
--    the last owner.
drop policy if exists profiles_delete_team on public.profiles;

create policy profiles_delete_team
  on public.profiles
  for delete
  to authenticated
  using (
    gym_id = public.current_gym_id()
    and id <> auth.uid()
    and public.has_permission(auth.uid(), 'settings.inviteUsers')
  );
