-- 0019_invite_signup_trigger.sql
-- Step 14.6 — teach handle_new_user to branch on invite metadata.
--
-- Two signup paths now share auth.users.on_insert:
--
--   1. Owner signup (existing): metadata carries gym_name + full_name.
--      Trigger creates a new gym + an owner profile. Unchanged behavior.
--
--   2. Invite acceptance (new): metadata carries gym_id + role +
--      full_name (no gym_name). Trigger creates ONLY the profile,
--      attaching it to the existing gym with the invited role. The
--      gym already exists; we never create a second one.
--
-- Metadata source: invite-user Edge Function (Step 14.6) calls
-- supabase.auth.admin.inviteUserByEmail(email, { data: { gym_id, role,
-- full_name } }). The invited user clicks the magic link, lands on the
-- redirect URL with a fresh session, and this trigger fires once.
--
-- Hard rules:
--   * Branch is decided by presence of gym_id in metadata.
--     gym_id present  -> invite path (role + full_name required, NO gym created).
--     gym_id absent   -> owner signup path (gym_name + full_name required).
--   * Role must be in ('owner','manager','staff'). Anything else raises.
--   * gym_id must reference an existing gym row, else FK violation.
--   * full_name is required in BOTH paths.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gym_id    uuid;
  v_gym_name  text;
  v_full_name text;
  v_role      text;
  v_invite    text;
begin
  v_invite    := nullif(trim(coalesce(new.raw_user_meta_data ->> 'gym_id', '')), '');
  v_gym_name  := nullif(trim(coalesce(new.raw_user_meta_data ->> 'gym_name',  '')), '');
  v_full_name := nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), '');
  v_role      := nullif(trim(coalesce(new.raw_user_meta_data ->> 'role',      '')), '');

  if v_full_name is null then
    raise exception 'signup metadata.full_name is required' using errcode = '22023';
  end if;

  if v_invite is not null then
    -- Invite acceptance path.
    if v_role is null or v_role not in ('owner','manager','staff') then
      raise exception 'invite metadata.role must be owner|manager|staff'
        using errcode = '22023';
    end if;
    v_gym_id := v_invite::uuid;
    -- profiles.gym_id FK references gyms(id) -- a bogus gym_id raises a
    -- foreign-key violation here, which is the right denial.
    insert into public.profiles (id, gym_id, full_name, role)
    values (new.id, v_gym_id, v_full_name, v_role);
    return new;
  end if;

  -- Owner signup path (legacy, unchanged semantics).
  if v_gym_name is null then
    raise exception 'signup metadata.gym_name is required' using errcode = '22023';
  end if;

  insert into public.gyms (name, owner_email)
  values (v_gym_name, new.email)
  returning id into v_gym_id;

  insert into public.profiles (id, gym_id, full_name, role)
  values (new.id, v_gym_id, v_full_name, 'owner');

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public;

-- Trigger already exists from 0003 (on_auth_user_created) -- the CREATE OR
-- REPLACE above swaps the body without touching the trigger binding.
