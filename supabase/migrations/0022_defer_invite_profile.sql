-- 0022_defer_invite_profile.sql
-- Step 14.6 follow-up. The original handle_new_user (0019) created the
-- invitee's profile immediately on auth.users INSERT -- which is when
-- inviteUserByEmail provisions the user, BEFORE they've actually
-- clicked the magic link. Result: pending invitees show up in the
-- Settings → Team list as if they'd already accepted.
--
-- Fix: split into two triggers:
--
--   1. on_auth_user_created (INSERT, existing): owner signup path
--      ONLY. If invite metadata is present (gym_id in raw_user_meta_data),
--      skip profile creation and let the confirmation trigger handle it.
--
--   2. on_auth_user_confirmed (UPDATE OF email_confirmed_at, NEW): runs
--      when the invitee clicks the magic link and Supabase Auth sets
--      email_confirmed_at. Reads the SAME invite metadata that was
--      written on inviteUserByEmail, creates the profile, attaches them
--      to the gym with the chosen role.
--
-- Net effect:
--
--   * Owner signup -- unchanged. Profile created on INSERT, same as 0019.
--   * Invite send -- auth.users row created, NO profile yet. Owner does
--     NOT see them in Settings → Team.
--   * Invite accept (magic link click) -- email_confirmed_at flips NULL
--     to now(), the UPDATE trigger fires, profile created. NOW they
--     appear in Settings → Team.
--
-- Idempotent on profiles INSERT (ON CONFLICT DO NOTHING) so a misfire
-- can't double-insert.

------------------------------------------------------------------------
-- 1. INSERT trigger: owner signup only.
------------------------------------------------------------------------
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
  v_invite    text;
begin
  v_invite    := nullif(trim(coalesce(new.raw_user_meta_data ->> 'gym_id', '')), '');
  v_gym_name  := nullif(trim(coalesce(new.raw_user_meta_data ->> 'gym_name', '')), '');
  v_full_name := nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), '');

  if v_full_name is null then
    raise exception 'signup metadata.full_name is required' using errcode = '22023';
  end if;

  if v_invite is not null then
    -- Invite path: do nothing here. handle_user_confirmed creates the
    -- profile when the invitee clicks their magic link.
    return new;
  end if;

  -- Owner signup path (unchanged from 0019 semantics).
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

------------------------------------------------------------------------
-- 2. UPDATE OF email_confirmed_at trigger: invite acceptance path.
------------------------------------------------------------------------
create or replace function public.handle_user_confirmed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gym_id    uuid;
  v_full_name text;
  v_role      text;
  v_invite    text;
begin
  -- Only act on the NULL → NOT NULL transition. Other updates to
  -- auth.users (password change, metadata edit, etc.) are no-ops here.
  if old.email_confirmed_at is not null then
    return new;
  end if;
  if new.email_confirmed_at is null then
    return new;
  end if;

  v_invite    := nullif(trim(coalesce(new.raw_user_meta_data ->> 'gym_id', '')), '');
  v_full_name := nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), '');
  v_role      := nullif(trim(coalesce(new.raw_user_meta_data ->> 'role', '')), '');

  -- Not an invite acceptance (e.g. an owner re-confirming after an
  -- email change) -- nothing to do, owner profile already exists.
  if v_invite is null then
    return new;
  end if;

  if v_full_name is null then
    raise exception 'invite metadata.full_name is required' using errcode = '22023';
  end if;
  if v_role is null or v_role not in ('owner', 'manager', 'staff') then
    raise exception 'invite metadata.role must be owner|manager|staff'
      using errcode = '22023';
  end if;

  v_gym_id := v_invite::uuid;

  -- ON CONFLICT DO NOTHING: if a profile already exists for this UID
  -- (edge case: trigger misfire, manual re-confirm), don't blow up.
  insert into public.profiles (id, gym_id, full_name, role)
  values (new.id, v_gym_id, v_full_name, v_role)
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_user_confirmed() from public;

drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed
  after update of email_confirmed_at on auth.users
  for each row execute function public.handle_user_confirmed();
