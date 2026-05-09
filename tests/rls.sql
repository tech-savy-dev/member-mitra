-- tests/rls.sql
-- Verifies tenant isolation policies on gyms and profiles, and the signup trigger.
-- Wrapped in a transaction with ROLLBACK at the end -- leaves no persistent data.
-- Run with:  npm run test:rls   (or)   bash scripts/test-rls.sh

\set ON_ERROR_STOP on

begin;

-- Set up two synthetic auth users; the on_auth_user_created trigger will
-- create the matching gyms and profiles rows for us.
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000',
   'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1',
   'authenticated', 'authenticated',
   'rls-a@test.local',
   '{"gym_name":"RLS Test A","full_name":"User A"}'::jsonb,
   now(), now()),
  ('00000000-0000-0000-0000-000000000000',
   'b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1',
   'authenticated', 'authenticated',
   'rls-b@test.local',
   '{"gym_name":"RLS Test B","full_name":"User B"}'::jsonb,
   now(), now());

-- Tiny assertion helper. Lives in pg_temp so it disappears with the rollback.
create or replace function pg_temp.assert_eq(actual int, expected int, msg text)
returns void
language plpgsql
as $$
begin
  if actual <> expected then
    raise exception 'FAIL: %; got %, expected %', msg, actual, expected;
  end if;
  raise notice 'PASS: % (% = %)', msg, actual, expected;
end;
$$;

-- ===========================================================================
-- Test 1: anon role is denied SELECT on both tables
-- ===========================================================================
set local role anon;
select pg_temp.assert_eq((select count(*)::int from public.gyms),     0, 'anon sees zero gyms');
select pg_temp.assert_eq((select count(*)::int from public.profiles), 0, 'anon sees zero profiles');
reset role;

-- ===========================================================================
-- Test 2: user A's session sees only Gym A and only their own profile
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms where name = 'RLS Test A'), 1,
  'user A sees Gym A');
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms where name = 'RLS Test B'), 0,
  'user A is BLOCKED from Gym B');
select pg_temp.assert_eq(
  (select count(*)::int from public.profiles where id = 'b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1'), 0,
  'user A is BLOCKED from user B profile');
reset role;

-- ===========================================================================
-- Test 3: user B's session sees only Gym B (symmetric to test 2)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms where name = 'RLS Test B'), 1,
  'user B sees Gym B');
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms where name = 'RLS Test A'), 0,
  'user B is BLOCKED from Gym A');
reset role;

-- ===========================================================================
-- Test 4: cross-tenant UPDATE is blocked (0 rows affected, target unchanged)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
with updated as (
  update public.gyms set name = 'HACKED' where name = 'RLS Test B' returning id
)
select pg_temp.assert_eq(
  (select count(*)::int from updated), 0,
  'user A UPDATE on Gym B affected zero rows');
reset role;

-- Sanity: Gym B's name is still intact (assert from superuser)
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms where name = 'RLS Test B'), 1,
  'Gym B unchanged after cross-tenant UPDATE attempt');

-- ===========================================================================
-- Test 5: signup without required metadata raises and rolls back
-- ===========================================================================
do $$
begin
  begin
    insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    values (
      '00000000-0000-0000-0000-000000000000',
      'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1',
      'authenticated', 'authenticated',
      'rls-c@test.local',
      '{"full_name":"Has No Gym"}'::jsonb,
      now(), now()
    );
    raise exception 'FAIL: signup without gym_name should have raised, but inserted cleanly';
  exception when others then
    if sqlerrm like '%signup metadata.gym_name is required%' then
      raise notice 'PASS: signup without gym_name raises ''%''', sqlerrm;
    else
      raise exception 'FAIL: wrong error: %', sqlerrm;
    end if;
  end;
end;
$$;

-- ===========================================================================
-- Test 6: signup without full_name also raises
-- ===========================================================================
do $$
begin
  begin
    insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    values (
      '00000000-0000-0000-0000-000000000000',
      'd1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1',
      'authenticated', 'authenticated',
      'rls-d@test.local',
      '{"gym_name":"No Name Gym"}'::jsonb,
      now(), now()
    );
    raise exception 'FAIL: signup without full_name should have raised';
  exception when others then
    if sqlerrm like '%signup metadata.full_name is required%' then
      raise notice 'PASS: signup without full_name raises ''%''', sqlerrm;
    else
      raise exception 'FAIL: wrong error: %', sqlerrm;
    end if;
  end;
end;
$$;

rollback;

-- After rollback, persistent data (e.g. Alice/Bob created via the GoTrue admin
-- API in earlier verification) is untouched. The synthetic RLS test users
-- created in this transaction are gone.
