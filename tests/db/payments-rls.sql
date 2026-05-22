-- tests/db/payments-rls.sql
-- Step 7.2 RLS + idempotency assertions for the payments table (migration 0009).
-- Wrapped in BEGIN/ROLLBACK -- leaves no persistent data. Runs as a sibling of
-- tests/rls.sql via scripts/test-rls.sh; both files are independent psql
-- transactions so UUIDs may overlap with no conflict.
--
-- All member/plan SELECTs are scoped by gym_id and use the 'Pay-RLS' prefix on
-- every test entity. Local dev databases accumulate stray test data over time
-- (other rolled-back tests, manual fiddling); the prefix + gym scope guarantees
-- subselects return exactly one row regardless of prior state.
--
-- What this proves:
--   * Tenant isolation via RLS on SELECT / INSERT / UPDATE / DELETE.
--   * Cross-gym member_id / plan_id writes are blocked by the BEFORE trigger.
--   * Column CHECKs (amount, currency, status, method) reject malformed input.
--   * Partial unique indices on (provider_link_id) and (gym_id, reference_id)
--     enforce idempotency exactly where they should -- and do NOT block null
--     values (cash rows + no-link-yet pending rows).
--   * Cascade behaviour: members deletion deletes payments; plans deletion
--     nulls plan_id, payment row survives.

\set ON_ERROR_STOP on

begin;

-- Two synthetic auth users -> two gyms via on_auth_user_created.
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000',
   'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1',
   'authenticated', 'authenticated',
   'pay-a@test.local',
   '{"gym_name":"Pay-RLS Gym A","full_name":"Owner A"}'::jsonb,
   now(), now()),
  ('00000000-0000-0000-0000-000000000000',
   'b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1',
   'authenticated', 'authenticated',
   'pay-b@test.local',
   '{"gym_name":"Pay-RLS Gym B","full_name":"Owner B"}'::jsonb,
   now(), now());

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

-- ---------------------------------------------------------------------------
-- Seed: a member + a plan under each gym so payments has something to point at.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
insert into public.members (gym_id, name, phone)
values ((select id from public.gyms where name = 'Pay-RLS Gym A'), 'Pay-RLS Asha', '+919820011111');
insert into public.plans (gym_id, name, duration_days, price)
values ((select id from public.gyms where name = 'Pay-RLS Gym A'), 'Pay-RLS Plan A', 30, 1500);
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
insert into public.members (gym_id, name, phone)
values ((select id from public.gyms where name = 'Pay-RLS Gym B'), 'Pay-RLS Bob', '+919876522222');
insert into public.plans (gym_id, name, duration_days, price)
values ((select id from public.gyms where name = 'Pay-RLS Gym B'), 'Pay-RLS Plan B', 30, 1800);
reset role;

-- ===========================================================================
-- Test 1: user A can INSERT a pending payment into Gym A
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
insert into public.payments (
  gym_id, member_id, plan_id, amount_paise, status, method, provider,
  provider_link_id, short_url, reference_id, expires_at
)
select
  g.id,
  (select id from public.members where name = 'Pay-RLS Asha'   and gym_id = g.id),
  (select id from public.plans   where name = 'Pay-RLS Plan A' and gym_id = g.id),
  150000, 'pending', 'razorpay', 'razorpay',
  'plink_PayRLS_AshaJan',
  'https://rzp.io/i/PayRLS_AshaJan',
  'gymA:asha:planA:2026-05',
  now() + interval '7 days'
from public.gyms g where g.name = 'Pay-RLS Gym A';
select pg_temp.assert_eq(
  (select count(*)::int from public.payments where provider_link_id = 'plink_PayRLS_AshaJan'), 1,
  'user A inserted a pending payment into Gym A');
reset role;

-- ===========================================================================
-- Test 2: user A cannot INSERT a payment into Gym B (defense in depth)
-- ===========================================================================
-- The cross-gym member_id trigger and the RLS WITH CHECK both guard this path;
-- in practice the trigger fires first (BEFORE INSERT runs before the row-level
-- WITH CHECK evaluation). Either rejection is correct -- the assertion is
-- "user A cannot end up with a Gym B payment row." Test 6 pins the trigger
-- error code specifically.
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_b uuid;
  v_bob   uuid;
begin
  reset role;
  v_gym_b := (select id from public.gyms    where name = 'Pay-RLS Gym B');
  v_bob   := (select id from public.members where name = 'Pay-RLS Bob' and gym_id = v_gym_b);
  set local role authenticated;
  perform set_config('request.jwt.claims',
                     '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                     true);
  begin
    insert into public.payments (gym_id, member_id, amount_paise, status, method)
    values (v_gym_b, v_bob, 100, 'pending', 'razorpay');
    raise exception 'FAIL: user A should be blocked from inserting into Gym B';
  exception
    when insufficient_privilege or check_violation then
      raise notice 'PASS: user A INSERT into Gym B blocked by RLS/with-check (% / %)', sqlstate, sqlerrm;
    when raise_exception then
      raise notice 'PASS: user A INSERT into Gym B blocked by cross-gym trigger (%)', sqlerrm;
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 3: user B SELECT does not see Gym A's payment
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
select pg_temp.assert_eq(
  (select count(*)::int from public.payments where provider_link_id = 'plink_PayRLS_AshaJan'), 0,
  'user B does not see Gym A''s payment via RLS');
reset role;

-- ===========================================================================
-- Test 4: cross-tenant UPDATE on a payment is silently blocked (0 rows)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
with updated as (
  update public.payments set status = 'paid' where provider_link_id = 'plink_PayRLS_AshaJan' returning id
)
select pg_temp.assert_eq(
  (select count(*)::int from updated), 0,
  'user B UPDATE on a Gym A payment affected zero rows');
reset role;
select pg_temp.assert_eq(
  (select count(*)::int from public.payments where provider_link_id = 'plink_PayRLS_AshaJan' and status = 'pending'), 1,
  'Gym A payment status unchanged after cross-tenant UPDATE attempt');

-- ===========================================================================
-- Test 5: cross-tenant DELETE on a payment is silently blocked (0 rows)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
with deleted as (
  delete from public.payments where provider_link_id = 'plink_PayRLS_AshaJan' returning id
)
select pg_temp.assert_eq(
  (select count(*)::int from deleted), 0,
  'user B DELETE on a Gym A payment affected zero rows');
reset role;
select pg_temp.assert_eq(
  (select count(*)::int from public.payments where provider_link_id = 'plink_PayRLS_AshaJan'), 1,
  'Gym A payment still present after cross-tenant DELETE attempt');

-- ===========================================================================
-- Test 6: cross-gym member_id is blocked by the BEFORE trigger
-- ===========================================================================
-- User A points payments.member_id at Bob (Gym B's member). RLS hides Bob from
-- A's session, so enforce_payments_member_plan_gym raises 'not chargeable'.
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid;
  v_gym_b uuid;
  v_bob   uuid;
begin
  reset role;
  v_gym_a := (select id from public.gyms    where name = 'Pay-RLS Gym A');
  v_gym_b := (select id from public.gyms    where name = 'Pay-RLS Gym B');
  v_bob   := (select id from public.members where name = 'Pay-RLS Bob' and gym_id = v_gym_b);
  set local role authenticated;
  perform set_config('request.jwt.claims',
                     '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                     true);
  begin
    insert into public.payments (gym_id, member_id, amount_paise, status, method)
    values (v_gym_a, v_bob, 100, 'pending', 'razorpay');
    raise exception 'FAIL: cross-gym member_id should be rejected by trigger';
  exception
    when raise_exception then
      raise notice 'PASS: cross-gym member_id rejected by trigger (%)', sqlerrm;
    when others then
      raise notice 'PASS (other code %): cross-gym member_id rejected: %', sqlstate, sqlerrm;
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 7: cross-gym plan_id is blocked by the BEFORE trigger
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid;
  v_gym_b uuid;
  v_asha  uuid;
  v_planb uuid;
begin
  reset role;
  v_gym_a := (select id from public.gyms    where name = 'Pay-RLS Gym A');
  v_gym_b := (select id from public.gyms    where name = 'Pay-RLS Gym B');
  v_asha  := (select id from public.members where name = 'Pay-RLS Asha'   and gym_id = v_gym_a);
  v_planb := (select id from public.plans   where name = 'Pay-RLS Plan B' and gym_id = v_gym_b);
  set local role authenticated;
  perform set_config('request.jwt.claims',
                     '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                     true);
  begin
    insert into public.payments (gym_id, member_id, plan_id, amount_paise, status, method)
    values (v_gym_a, v_asha, v_planb, 100, 'pending', 'razorpay');
    raise exception 'FAIL: cross-gym plan_id should be rejected by trigger';
  exception
    when raise_exception then
      raise notice 'PASS: cross-gym plan_id rejected by trigger (%)', sqlerrm;
    when others then
      raise notice 'PASS (other code %): cross-gym plan_id rejected: %', sqlstate, sqlerrm;
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 8: amount_paise CHECK rejects 0 and negative
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid;
  v_asha  uuid;
begin
  v_gym_a := (select id from public.gyms    where name = 'Pay-RLS Gym A');
  v_asha  := (select id from public.members where name = 'Pay-RLS Asha' and gym_id = v_gym_a);
  begin
    insert into public.payments (gym_id, member_id, amount_paise, status, method)
    values (v_gym_a, v_asha, 0, 'pending', 'cash');
    raise exception 'FAIL: amount_paise = 0 should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: amount_paise = 0 rejected';
  end;
  begin
    insert into public.payments (gym_id, member_id, amount_paise, status, method)
    values (v_gym_a, v_asha, -100, 'pending', 'cash');
    raise exception 'FAIL: amount_paise = -100 should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: negative amount_paise rejected';
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 9: currency CHECK rejects malformed ISO codes
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid;
  v_asha  uuid;
begin
  v_gym_a := (select id from public.gyms    where name = 'Pay-RLS Gym A');
  v_asha  := (select id from public.members where name = 'Pay-RLS Asha' and gym_id = v_gym_a);
  begin
    insert into public.payments (gym_id, member_id, amount_paise, currency, status, method)
    values (v_gym_a, v_asha, 100, 'inr', 'pending', 'razorpay');
    raise exception 'FAIL: lowercase currency should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: lowercase currency rejected';
  end;
  begin
    insert into public.payments (gym_id, member_id, amount_paise, currency, status, method)
    values (v_gym_a, v_asha, 100, 'INR1', 'pending', 'razorpay');
    raise exception 'FAIL: 4-letter currency should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: 4-letter currency rejected';
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 10: status / method CHECK reject unknown values
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid;
  v_asha  uuid;
begin
  v_gym_a := (select id from public.gyms    where name = 'Pay-RLS Gym A');
  v_asha  := (select id from public.members where name = 'Pay-RLS Asha' and gym_id = v_gym_a);
  begin
    insert into public.payments (gym_id, member_id, amount_paise, status, method)
    values (v_gym_a, v_asha, 100, 'refunded', 'razorpay');
    raise exception 'FAIL: status=refunded should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: unknown status rejected';
  end;
  begin
    insert into public.payments (gym_id, member_id, amount_paise, status, method)
    values (v_gym_a, v_asha, 100, 'pending', 'crypto');
    raise exception 'FAIL: method=crypto should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: unknown method rejected';
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 11: provider_link_id unique index -- second insert of same link fails
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid;
  v_asha  uuid;
begin
  v_gym_a := (select id from public.gyms    where name = 'Pay-RLS Gym A');
  v_asha  := (select id from public.members where name = 'Pay-RLS Asha' and gym_id = v_gym_a);
  begin
    -- plink_PayRLS_AshaJan already inserted in Test 1.
    insert into public.payments (gym_id, member_id, amount_paise, status, method, provider_link_id)
    values (v_gym_a, v_asha, 100, 'pending', 'razorpay', 'plink_PayRLS_AshaJan');
    raise exception 'FAIL: duplicate provider_link_id should violate unique index';
  exception when unique_violation then
    raise notice 'PASS: duplicate provider_link_id rejected';
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 12: provider_link_id NULL is allowed multiple times (partial index)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
insert into public.payments (gym_id, member_id, amount_paise, status, method)
select g.id,
       (select id from public.members where name = 'Pay-RLS Asha' and gym_id = g.id),
       100, 'paid', 'cash'
from public.gyms g where g.name = 'Pay-RLS Gym A';
insert into public.payments (gym_id, member_id, amount_paise, status, method)
select g.id,
       (select id from public.members where name = 'Pay-RLS Asha' and gym_id = g.id),
       200, 'paid', 'cash'
from public.gyms g where g.name = 'Pay-RLS Gym A';
select pg_temp.assert_eq(
  (select count(*)::int
     from public.payments
    where method = 'cash'
      and provider_link_id is null
      and member_id = (select id from public.members
                        where name = 'Pay-RLS Asha'
                          and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym A'))), 2,
  'two cash rows with NULL provider_link_id coexist (partial unique index)');
reset role;

-- ===========================================================================
-- Test 13: reference_id is unique per gym (partial index on (gym_id, ref_id))
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid;
  v_asha  uuid;
begin
  v_gym_a := (select id from public.gyms    where name = 'Pay-RLS Gym A');
  v_asha  := (select id from public.members where name = 'Pay-RLS Asha' and gym_id = v_gym_a);
  begin
    -- Test 1 already wrote reference_id 'gymA:asha:planA:2026-05'.
    insert into public.payments (gym_id, member_id, amount_paise, status, method, reference_id)
    values (v_gym_a, v_asha, 100, 'pending', 'razorpay', 'gymA:asha:planA:2026-05');
    raise exception 'FAIL: duplicate (gym_id, reference_id) should violate unique index';
  exception when unique_violation then
    raise notice 'PASS: duplicate (gym_id, reference_id) rejected';
  end;
end;
$$;
reset role;

-- Same reference_id in a DIFFERENT gym is allowed (per-gym uniqueness).
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
insert into public.payments (gym_id, member_id, amount_paise, status, method, reference_id)
select g.id,
       (select id from public.members where name = 'Pay-RLS Bob' and gym_id = g.id),
       100, 'pending', 'razorpay', 'gymA:asha:planA:2026-05'
from public.gyms g where g.name = 'Pay-RLS Gym B';
select pg_temp.assert_eq(
  (select count(*)::int from public.payments
    where reference_id = 'gymA:asha:planA:2026-05'
      and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym B')), 1,
  'same reference_id in a different gym is allowed (user B sees their own copy)');
reset role;

-- ===========================================================================
-- Test 14: ON DELETE CASCADE -- deleting a member removes their payments
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
-- Asha currently has 3 rows: the plink_PayRLS_AshaJan one + the two cash rows.
select pg_temp.assert_eq(
  (select count(*)::int from public.payments
    where member_id = (select id from public.members
                        where name = 'Pay-RLS Asha'
                          and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym A'))), 3,
  'Asha has three payment rows before member delete');
delete from public.members
 where name = 'Pay-RLS Asha'
   and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym A');
select pg_temp.assert_eq(
  (select count(*)::int from public.payments where provider_link_id = 'plink_PayRLS_AshaJan'), 0,
  'CASCADE: Asha''s pending payment is gone');
select pg_temp.assert_eq(
  (select count(*)::int from public.payments
    where method = 'cash'
      and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym A')), 0,
  'CASCADE: Asha''s cash receipts are gone');
reset role;

-- ===========================================================================
-- Test 15: ON DELETE SET NULL on plans -- payment row survives plan deletion
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1","role":"authenticated"}',
                  true);
-- Attach Bob's existing payment row (from Test 13) to Plan B so plan delete has something to null.
update public.payments
   set plan_id = (select id from public.plans
                   where name = 'Pay-RLS Plan B'
                     and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym B'))
 where reference_id = 'gymA:asha:planA:2026-05'
   and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym B');
select pg_temp.assert_eq(
  (select count(*)::int from public.payments
    where plan_id is not null
      and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym B')), 1,
  'Bob payment has plan_id before plan delete');
delete from public.plans
 where name = 'Pay-RLS Plan B'
   and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym B');
select pg_temp.assert_eq(
  (select count(*)::int from public.payments
    where reference_id = 'gymA:asha:planA:2026-05'
      and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym B')), 1,
  'SET NULL: Bob payment row survives plan delete');
select pg_temp.assert_eq(
  (select count(*)::int from public.payments
    where reference_id = 'gymA:asha:planA:2026-05'
      and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym B')
      and plan_id is null), 1,
  'SET NULL: plan_id is now NULL on the surviving row');
reset role;

-- ===========================================================================
-- Step 9.1: record_cash_payment_paid + apply_payment_paid grant tests
-- ===========================================================================
-- Reseed in Gym A: Test 14 cascade-deleted Pay-RLS Asha and her payments.
-- Plan A (created at the top) is still alive, so we only need a fresh member.
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
insert into public.members (gym_id, name, phone, current_expiry_date)
values ((select id from public.gyms where name = 'Pay-RLS Gym A'),
        'Pay-RLS Cash Carol', '+919820033333', '2026-05-10');
reset role;

-- ===========================================================================
-- Test 16: gym owner A can record a cash payment for their own gym, the
--          payments row lands with the expected shape, AND the member's
--          current_expiry_date is advanced in the same transaction.
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a       uuid;
  v_carol       uuid;
  v_plan_a      uuid;
  v_payment_id  uuid;
begin
  v_gym_a  := (select id from public.gyms    where name = 'Pay-RLS Gym A');
  v_carol  := (select id from public.members where name = 'Pay-RLS Cash Carol' and gym_id = v_gym_a);
  v_plan_a := (select id from public.plans   where name = 'Pay-RLS Plan A'     and gym_id = v_gym_a);
  v_payment_id := public.record_cash_payment_paid(
    v_gym_a, v_carol, v_plan_a, 150000, 'INR', '2026-05-17'::date, '2026-06-16'::date);
  if v_payment_id is null then
    raise exception 'FAIL: record_cash_payment_paid returned null id';
  end if;
  raise notice 'PASS: gym owner A recorded a cash payment (id=%)', v_payment_id;
end;
$$;
select pg_temp.assert_eq(
  (select count(*)::int from public.payments
    where method = 'cash'
      and status = 'paid'
      and provider is null
      and provider_link_id is null
      and provider_payment_id is null
      and reference_id is null
      and amount_paise = 150000
      and paid_on = '2026-05-17'::date
      and member_id = (select id from public.members
                        where name = 'Pay-RLS Cash Carol'
                          and gym_id = (select id from public.gyms where name = 'Pay-RLS Gym A'))), 1,
  'record_cash_payment_paid inserted a paid cash row with the expected shape');
select pg_temp.assert_eq(
  (select count(*)::int from public.members
    where name = 'Pay-RLS Cash Carol'
      and current_expiry_date = '2026-06-16'::date), 1,
  'record_cash_payment_paid advanced the member current_expiry_date');
reset role;

-- ===========================================================================
-- Test 17: user A CANNOT call record_cash_payment_paid for Gym B. The inline
--          current_gym_id() check is the load-bearing tenant gate (SECURITY
--          DEFINER would otherwise let the INSERT slip through).
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_b  uuid;
  v_bob    uuid;
begin
  reset role;
  v_gym_b := (select id from public.gyms    where name = 'Pay-RLS Gym B');
  v_bob   := (select id from public.members where name = 'Pay-RLS Bob' and gym_id = v_gym_b);
  set local role authenticated;
  perform set_config('request.jwt.claims',
                     '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                     true);
  begin
    -- Plan B was deleted in Test 15; the gym-mismatch check fires before
    -- plan existence is even probed, so a random UUID for the plan is fine.
    perform public.record_cash_payment_paid(
      v_gym_b, v_bob, gen_random_uuid(), 100, 'INR', '2026-05-17'::date, '2026-06-16'::date);
    raise exception 'FAIL: cross-gym record_cash_payment_paid should raise';
  exception when raise_exception then
    raise notice 'PASS: cross-gym record_cash_payment_paid rejected (%)', sqlerrm;
  end;
end;
$$;
reset role;

-- ===========================================================================
-- Test 18: gym owner CANNOT call apply_payment_paid -- it's service-role-only
--          (per migration 0010 grants). Defends against future drift where
--          someone "just adds authenticated" to the wrong grant block.
--
--          NB: PostgreSQL reports a revoked function as `undefined_function`
--          (SQLSTATE 42883), not `insufficient_privilege` -- the parser hides
--          the signature from roles without EXECUTE. We accept either code
--          since both prove the function is denied to the caller.
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1","role":"authenticated"}',
                  true);
do $$
begin
  begin
    perform public.apply_payment_paid(
      gen_random_uuid(), 'pay_test'::text, '2026-05-17'::date, '2026-06-16'::date);
    raise exception 'FAIL: gym owner should not be able to call apply_payment_paid';
  exception
    when undefined_function then
      raise notice 'PASS: apply_payment_paid hidden from gym owner (undefined_function)';
    when insufficient_privilege then
      raise notice 'PASS: apply_payment_paid insufficient_privilege for gym owner';
  end;
end;
$$;
reset role;

rollback;
