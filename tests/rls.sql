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

-- ===========================================================================
-- Test 7: user A can INSERT a member into their own gym
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);

insert into public.members (gym_id, name, phone)
values (
  (select id from public.gyms where name = 'RLS Test A'),
  'Asha Patel',
  '+919820014523'
);
select pg_temp.assert_eq(
  (select count(*)::int from public.members where name = 'Asha Patel'), 1,
  'user A inserted a member into Gym A');
reset role;

-- ===========================================================================
-- Test 8: user A cannot INSERT a member into Gym B (with-check fires)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_b uuid := (select id from public.gyms where name = 'RLS Test B');
begin
  begin
    insert into public.members (gym_id, name, phone)
    values (v_gym_b, 'Hacker Inserted', '+919999999999');
    raise exception 'FAIL: user A should be blocked from inserting into Gym B';
  exception when insufficient_privilege or check_violation then
    raise notice 'PASS: user A INSERT into Gym B blocked (% / %)', sqlstate, sqlerrm;
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 9: user B's session inserts a member into their own gym
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
insert into public.members (gym_id, name, phone)
values (
  (select id from public.gyms where name = 'RLS Test B'),
  'Bob Member',
  '+919876543210'
);
-- Same session sees only their own gym's members.
select pg_temp.assert_eq(
  (select count(*)::int from public.members), 1,
  'user B sees only their own gym members (1 row)');
select pg_temp.assert_eq(
  (select count(*)::int from public.members where name = 'Asha Patel'), 0,
  'user B is BLOCKED from seeing Asha (Gym A member)');
reset role;

-- ===========================================================================
-- Test 10: user A SELECT sees only Asha (Gym A), not Bob (Gym B)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
select pg_temp.assert_eq(
  (select count(*)::int from public.members), 1,
  'user A sees only their own gym members (1 row)');
select pg_temp.assert_eq(
  (select count(*)::int from public.members where name = 'Bob Member'), 0,
  'user A is BLOCKED from seeing Bob (Gym B member)');
reset role;

-- ===========================================================================
-- Test 11: cross-tenant UPDATE on a member is silently blocked (0 rows)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
with updated as (
  update public.members set name = 'HACKED' where name = 'Bob Member' returning id
)
select pg_temp.assert_eq(
  (select count(*)::int from updated), 0,
  'user A UPDATE on Bob (Gym B) affected zero rows');
reset role;
-- Sanity (superuser): Bob's name is intact.
select pg_temp.assert_eq(
  (select count(*)::int from public.members where name = 'Bob Member'), 1,
  'Bob unchanged after cross-tenant UPDATE attempt');

-- ===========================================================================
-- Test 12: cross-tenant DELETE on a member is silently blocked (0 rows)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
with deleted as (
  delete from public.members where name = 'Bob Member' returning id
)
select pg_temp.assert_eq(
  (select count(*)::int from deleted), 0,
  'user A DELETE on Bob (Gym B) affected zero rows');
reset role;
-- Sanity: Bob still exists.
select pg_temp.assert_eq(
  (select count(*)::int from public.members where name = 'Bob Member'), 1,
  'Bob still present after cross-tenant DELETE attempt');

-- ===========================================================================
-- Test 13: phone uniqueness is per-gym, not global
-- ===========================================================================
-- Same phone as Asha BUT in Gym B should succeed (different tenant).
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
insert into public.members (gym_id, name, phone)
values (
  (select id from public.gyms where name = 'RLS Test B'),
  'Same Phone Different Gym',
  '+919820014523'
);
select pg_temp.assert_eq(
  (select count(*)::int from public.members where name = 'Same Phone Different Gym'), 1,
  'same phone in a different gym is allowed');
reset role;

-- Duplicate phone within the same gym must fail.
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid := (select id from public.gyms where name = 'RLS Test A');
begin
  begin
    insert into public.members (gym_id, name, phone) values (v_gym_a, 'Asha Twin', '+919820014523');
    raise exception 'FAIL: duplicate phone in same gym should violate unique index';
  exception when unique_violation then
    raise notice 'PASS: duplicate phone in same gym rejected by members_gym_phone_key';
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 14: phone CHECK constraint rejects non +91 formats
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid := (select id from public.gyms where name = 'RLS Test A');
begin
  begin
    insert into public.members (gym_id, name, phone) values (v_gym_a, 'Bad Phone', '9820014523');
    raise exception 'FAIL: phone without +91 prefix should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: phone without +91 prefix rejected by members_phone_check';
  end;
  begin
    insert into public.members (gym_id, name, phone) values (v_gym_a, 'Bad Phone Long', '+9198200145230');
    raise exception 'FAIL: phone with 11 digits should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: 11-digit phone rejected by members_phone_check';
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 15: user A can INSERT a plan into their own gym
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
insert into public.plans (gym_id, name, duration_days, price_inr)
values (
  (select id from public.gyms where name = 'RLS Test A'),
  'Monthly Gym A',
  30,
  1500
);
select pg_temp.assert_eq(
  (select count(*)::int from public.plans where name = 'Monthly Gym A'), 1,
  'user A inserted a plan into Gym A');
reset role;

-- ===========================================================================
-- Test 16: user A cannot INSERT a plan into Gym B (with-check fires)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_b uuid := (select id from public.gyms where name = 'RLS Test B');
begin
  begin
    insert into public.plans (gym_id, name, duration_days, price_inr)
    values (v_gym_b, 'Hacker Plan', 30, 1);
    raise exception 'FAIL: user A should be blocked from inserting plan into Gym B';
  exception when insufficient_privilege or check_violation then
    raise notice 'PASS: user A INSERT plan into Gym B blocked (% / %)', sqlstate, sqlerrm;
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 17: user B inserts a plan into their own gym
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
insert into public.plans (gym_id, name, duration_days, price_inr)
values (
  (select id from public.gyms where name = 'RLS Test B'),
  'Yearly Gym B',
  365,
  12000
);
select pg_temp.assert_eq(
  (select count(*)::int from public.plans where name = 'Yearly Gym B'), 1,
  'user B inserted a plan into Gym B');
-- User B sees only their own gym's plans.
select pg_temp.assert_eq(
  (select count(*)::int from public.plans), 1,
  'user B sees only their own plans (1 row)');
select pg_temp.assert_eq(
  (select count(*)::int from public.plans where name = 'Monthly Gym A'), 0,
  'user B is BLOCKED from seeing Gym A plan');
reset role;

-- ===========================================================================
-- Test 18: user A SELECT sees only their plan, not Gym B's
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
select pg_temp.assert_eq(
  (select count(*)::int from public.plans), 1,
  'user A sees only their own plans (1 row)');
select pg_temp.assert_eq(
  (select count(*)::int from public.plans where name = 'Yearly Gym B'), 0,
  'user A is BLOCKED from seeing Gym B plan');
reset role;

-- ===========================================================================
-- Test 19: cross-tenant UPDATE on a plan is silently blocked (0 rows)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
with updated as (
  update public.plans set name = 'HACKED' where name = 'Yearly Gym B' returning id
)
select pg_temp.assert_eq(
  (select count(*)::int from updated), 0,
  'user A UPDATE on Yearly Gym B affected zero rows');
reset role;
-- Sanity (superuser): Gym B plan name intact.
select pg_temp.assert_eq(
  (select count(*)::int from public.plans where name = 'Yearly Gym B'), 1,
  'Gym B plan unchanged after cross-tenant UPDATE attempt');

-- ===========================================================================
-- Test 20: cross-tenant DELETE on a plan is silently blocked (0 rows)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
with deleted as (
  delete from public.plans where name = 'Yearly Gym B' returning id
)
select pg_temp.assert_eq(
  (select count(*)::int from deleted), 0,
  'user A DELETE on Yearly Gym B affected zero rows');
reset role;
-- Sanity: Gym B plan still present.
select pg_temp.assert_eq(
  (select count(*)::int from public.plans where name = 'Yearly Gym B'), 1,
  'Gym B plan still present after cross-tenant DELETE attempt');

-- ===========================================================================
-- Test 21: duration_days CHECK rejects non-positive values
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid := (select id from public.gyms where name = 'RLS Test A');
begin
  begin
    insert into public.plans (gym_id, name, duration_days, price_inr)
    values (v_gym_a, 'Zero Days', 0, 100);
    raise exception 'FAIL: duration_days = 0 should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: duration_days = 0 rejected by plans CHECK';
  end;
  begin
    insert into public.plans (gym_id, name, duration_days, price_inr)
    values (v_gym_a, 'Negative Days', -1, 100);
    raise exception 'FAIL: duration_days = -1 should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: negative duration_days rejected by plans CHECK';
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 22: price_inr CHECK rejects negative values (0 is allowed -- free trial)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid := (select id from public.gyms where name = 'RLS Test A');
begin
  begin
    insert into public.plans (gym_id, name, duration_days, price_inr)
    values (v_gym_a, 'Negative Price', 30, -1);
    raise exception 'FAIL: price_inr = -1 should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: negative price_inr rejected by plans CHECK';
  end;
  -- Free trial plan: price_inr = 0 must succeed.
  insert into public.plans (gym_id, name, duration_days, price_inr)
  values (v_gym_a, 'Free Trial', 7, 0);
end;
$$;
select pg_temp.assert_eq(
  (select count(*)::int from public.plans where name = 'Free Trial'), 1,
  'free trial plan (price_inr = 0) accepted');
reset role;

-- ===========================================================================
-- Test 23: plan name is unique per gym (same name in another gym is fine)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid := (select id from public.gyms where name = 'RLS Test A');
begin
  begin
    insert into public.plans (gym_id, name, duration_days, price_inr)
    values (v_gym_a, 'Monthly Gym A', 60, 2000);
    raise exception 'FAIL: duplicate plan name in same gym should violate unique index';
  exception when unique_violation then
    raise notice 'PASS: duplicate plan name in same gym rejected by plans_gym_name_key';
  end;
end;
$$;
reset role;

-- Same plan name in a DIFFERENT gym must succeed (cross-tenant catalogs are independent).
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
insert into public.plans (gym_id, name, duration_days, price_inr)
values (
  (select id from public.gyms where name = 'RLS Test B'),
  'Monthly Gym A',
  30,
  1800
);
select pg_temp.assert_eq(
  (select count(*)::int from public.plans where name = 'Monthly Gym A'), 1,
  'same plan name in a different gym is allowed (user B sees their own copy)');
reset role;

-- ===========================================================================
-- Test 24: member.plan_id can reference a plan in the SAME gym
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
update public.members
   set plan_id = (select id from public.plans where name = 'Monthly Gym A' and gym_id = (select id from public.gyms where name = 'RLS Test A'))
 where name = 'Asha Patel';
select pg_temp.assert_eq(
  (select count(*)::int from public.members where name = 'Asha Patel' and plan_id is not null), 1,
  'Asha is now assigned a Gym A plan');
reset role;

-- ===========================================================================
-- Test 25: cross-tenant member.plan_id assignment is rejected by the trigger
-- ===========================================================================
-- User A guesses (or is told) a Gym B plan UUID. enforce_member_plan_same_gym
-- re-reads the plan under the caller's RLS -- Gym B plan is invisible, so the
-- trigger raises.
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  -- Read the Gym B plan id via a separate session (superuser context) by
  -- briefly resetting RLS. In a real attack the UUID would be guessed/leaked;
  -- here we hand it to the attacker directly to make the trigger do its job.
  v_gym_b_plan uuid;
begin
  reset role;
  v_gym_b_plan := (select id from public.plans where name = 'Yearly Gym B');
  set local role authenticated;
  perform set_config('request.jwt.claims',
                     '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                     true);
  begin
    update public.members set plan_id = v_gym_b_plan where name = 'Asha Patel';
    raise exception 'FAIL: assigning a Gym B plan to a Gym A member should be rejected';
  exception
    when raise_exception then
      raise notice 'PASS: cross-gym plan_id assignment rejected by trigger (%)', sqlerrm;
    when others then
      -- Accept any rejection but log so we notice if the error path changes.
      raise notice 'PASS (other code %): cross-gym plan_id assignment rejected: %', sqlstate, sqlerrm;
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 26: ON DELETE SET NULL -- removing a plan nullifies member.plan_id,
-- the member row survives, and current_expiry_date is preserved.
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
-- Set an expiry on Asha so we can verify it is NOT cleared by the plan delete.
update public.members set current_expiry_date = current_date + 30 where name = 'Asha Patel';
delete from public.plans where name = 'Monthly Gym A' and gym_id = (select id from public.gyms where name = 'RLS Test A');
select pg_temp.assert_eq(
  (select count(*)::int from public.members where name = 'Asha Patel'), 1,
  'Asha still exists after her plan is deleted');
select pg_temp.assert_eq(
  (select count(*)::int from public.members where name = 'Asha Patel' and plan_id is null), 1,
  'Asha.plan_id is now NULL (ON DELETE SET NULL fired)');
select pg_temp.assert_eq(
  (select count(*)::int from public.members where name = 'Asha Patel' and current_expiry_date is not null), 1,
  'Asha.current_expiry_date preserved after plan deletion');
reset role;

rollback;

-- After rollback, persistent data (e.g. Alice/Bob created via the GoTrue admin
-- API in earlier verification) is untouched. The synthetic RLS test users
-- created in this transaction are gone.
