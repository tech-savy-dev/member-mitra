-- 0003_signup_trigger.sql
-- On auth.users INSERT, atomically create the matching gyms + profiles rows.
-- Signup metadata is passed via supabase.auth.signUp({ options: { data: { gym_name, full_name } } })
-- and lands in auth.users.raw_user_meta_data.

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
begin
  v_gym_name  := nullif(trim(coalesce(new.raw_user_meta_data ->> 'gym_name',  '')), '');
  v_full_name := nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), '');

  if v_gym_name is null then
    raise exception 'signup metadata.gym_name is required'  using errcode = '22023';
  end if;
  if v_full_name is null then
    raise exception 'signup metadata.full_name is required' using errcode = '22023';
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
-- Only the trigger and superuser invoke this; no grants needed for application roles.

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
