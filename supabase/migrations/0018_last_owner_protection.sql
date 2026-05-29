-- 0018_last_owner_protection.sql
-- Step 14.7 — protect the "at least one owner per gym" invariant from
-- CLAUDE.md §14.3.
--
-- The invite flow (Step 14.6) lets owners change roles + remove invitees.
-- Without this trigger, the UI is the only thing stopping an owner from
-- demoting themselves OR deleting their own profile and leaving the gym
-- ownerless. UI gates are UX -- a leaked profile.update RPC call from a
-- shell would bypass them. This trigger is the DB-level safety net.
--
-- Invariant enforced:
--
--   For every gym, the count of profiles WHERE role = 'owner' AND
--   gym_id = $gym MUST be >= 1 at all times.
--
-- Two trigger surfaces:
--
--   1. ON UPDATE OF role: if the new role is NOT 'owner' AND the old role
--      WAS 'owner', verify another owner remains in the same gym.
--   2. ON DELETE: if the deleted row's role was 'owner', verify another
--      owner remains in the same gym.
--
-- Why a trigger and not a CHECK constraint:
--
--   CHECK constraints can only reference the current row, not table
--   aggregates. "Count of owners in this gym" requires looking at sibling
--   rows -- only a trigger can do that. Using DEFERRABLE INITIALLY
--   DEFERRED so a transactional swap (insert new owner + demote old in
--   one transaction) doesn't trip the trigger between the two writes;
--   the check fires at COMMIT, when both writes are visible.

create or replace function public.ensure_gym_has_owner()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_remaining int;
  v_gym_id    uuid;
begin
  -- On UPDATE the OLD row carries the gym + previous role. We only care
  -- when the change is owner -> non-owner; every other transition leaves
  -- the owner count alone (or increases it).
  if tg_op = 'UPDATE' then
    if OLD.role = 'owner' and NEW.role <> 'owner' then
      v_gym_id := OLD.gym_id;
    else
      return NEW;
    end if;
  elsif tg_op = 'DELETE' then
    if OLD.role = 'owner' then
      v_gym_id := OLD.gym_id;
    else
      return OLD;
    end if;
  else
    -- INSERT is unreachable for this trigger (we only attach to
    -- UPDATE + DELETE) but defend against a future ALTER TRIGGER.
    return null;
  end if;

  -- Count owners remaining in the gym AFTER this operation. Exclude
  -- the current row's id because on UPDATE the new role is non-owner
  -- (so the row no longer counts) and on DELETE the row is gone.
  select count(*) into v_remaining
    from public.profiles
   where gym_id = v_gym_id
     and role = 'owner'
     and id <> case when tg_op = 'UPDATE' then OLD.id else OLD.id end;

  if v_remaining = 0 then
    raise exception 'cannot remove the last owner of gym %', v_gym_id
      using errcode = '23514',
            hint = 'Promote another profile to owner first, then retry.';
  end if;

  return case when tg_op = 'DELETE' then OLD else NEW end;
end;
$$;

comment on function public.ensure_gym_has_owner() is
  'V1 RBAC invariant guard. Prevents the last owner of a gym from being demoted or deleted, per CLAUDE.md §14.3. Triggered by profiles_ensure_owner_*.';

-- Two triggers, one function. DEFERRABLE INITIALLY DEFERRED so a
-- transactional swap (insert promoted owner + demote previous) passes
-- the check at COMMIT rather than between rows.
drop trigger if exists profiles_ensure_owner_on_update on public.profiles;
create constraint trigger profiles_ensure_owner_on_update
  after update of role on public.profiles
  deferrable initially deferred
  for each row
  execute function public.ensure_gym_has_owner();

drop trigger if exists profiles_ensure_owner_on_delete on public.profiles;
create constraint trigger profiles_ensure_owner_on_delete
  after delete on public.profiles
  deferrable initially deferred
  for each row
  execute function public.ensure_gym_has_owner();
