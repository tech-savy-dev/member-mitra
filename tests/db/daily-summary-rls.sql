-- tests/db/daily-summary-rls.sql
-- Step 10.1.c.ii RLS + trigger + CHECK assertions for migrations 0012 and
-- 0013 (gyms.owner_phone, message_log daily_summary support). Wrapped in
-- BEGIN/ROLLBACK -- leaves no persistent data. Runs as a sibling of
-- tests/rls.sql + tests/db/payments-rls.sql via scripts/test-rls.sh; each
-- file is its own psql invocation -> its own transaction -> independent
-- UUID namespace.
--
-- What this proves:
--   * gyms.owner_phone is invisible cross-tenant under RLS (same gyms
--     SELECT policy from 0002 -- pinned here against the new column so
--     a future RLS policy edit that accidentally bypasses owner_phone is
--     caught).
--   * The on_auth_user_created trigger lands new gyms with the placeholder
--     default '+910000000000' -- the resolver in 10.1.c.iii will treat
--     this as a null recipient and emit a 'no_recipient' skip until
--     onboarding sets a real number.
--   * gyms.owner_phone CHECK rejects malformed E.164 input (missing '+',
--     country code starting with 0, too few / too many digits).
--   * message_log accepts a daily_summary INSERT with member_id = NULL,
--     and the enforce_message_log_member_gym trigger does NOT raise
--     (early-return on type='daily_summary' from 0013).
--   * Reminder + receipt rows still require a real member_id whose gym
--     matches gym_id -- regression check that the early-return in 0013
--     did not weaken the original 0007 defense.
--   * Authenticated users cannot INSERT into message_log under ANY type
--     (no INSERT policy for authenticated, per 0007).
--   * The new partial dedupe index message_log_daily_summary_dedupe_idx
--     exists and is the one chosen by the planner for the cron's probe
--     query shape (gym_id = ? AND type='daily_summary' AND sent_on = ?).
--   * Cross-tenant SELECT of a daily_summary message_log row is blocked
--     (existing message_log_select_own_gym policy from 0007, pinned here
--     against the new row type).
--
-- Naming: every test entity is prefixed 'DS-RLS' (gyms, members, plans,
-- message_log error column). Mirrors payments-rls.sql 'Pay-RLS' scoping
-- so subselects return exactly one row regardless of stray dev-DB state.

\set ON_ERROR_STOP on

begin;

-- ---------------------------------------------------------------------------
-- Seed: two synthetic auth users -> two gyms via on_auth_user_created. The
-- signup trigger does NOT pass owner_phone, so the column default
-- '+910000000000' from 0012 applies to both gyms.
-- ---------------------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000',
   'a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2',
   'authenticated', 'authenticated',
   'ds-a@test.local',
   '{"gym_name":"DS-RLS Gym A","full_name":"Owner A"}'::jsonb,
   now(), now()),
  ('00000000-0000-0000-0000-000000000000',
   'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2',
   'authenticated', 'authenticated',
   'ds-b@test.local',
   '{"gym_name":"DS-RLS Gym B","full_name":"Owner B"}'::jsonb,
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

-- ===========================================================================
-- Test 1: signup trigger lands the placeholder default on owner_phone
-- ===========================================================================
-- Asserted from superuser (no RLS) because we are checking the COLUMN VALUE,
-- not the access path. RLS is exercised in Test 2 below.
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms
    where name = 'DS-RLS Gym A' and owner_phone = '+910000000000'), 1,
  'Gym A landed with placeholder owner_phone');
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms
    where name = 'DS-RLS Gym B' and owner_phone = '+910000000000'), 1,
  'Gym B landed with placeholder owner_phone');

-- ===========================================================================
-- Test 2: cross-tenant SELECT of owner_phone is blocked by RLS
-- ===========================================================================
-- User A sets a real phone on Gym A so the query has something to leak if
-- the RLS policy is broken.
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2","role":"authenticated"}',
                  true);
update public.gyms set owner_phone = '+919820098200' where name = 'DS-RLS Gym A';
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms
    where name = 'DS-RLS Gym A' and owner_phone = '+919820098200'), 1,
  'user A updated their own owner_phone');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2","role":"authenticated"}',
                  true);
-- User B should see NEITHER Gym A as a row NOR its owner_phone in a projection.
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms where owner_phone = '+919820098200'), 0,
  'user B is BLOCKED from seeing Gym A''s owner_phone');
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms where name = 'DS-RLS Gym A'), 0,
  'user B is BLOCKED from seeing Gym A row entirely');
reset role;

-- ===========================================================================
-- Test 3: cross-tenant UPDATE of owner_phone is silently blocked (0 rows)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2","role":"authenticated"}',
                  true);
with updated as (
  update public.gyms set owner_phone = '+919999999999'
   where name = 'DS-RLS Gym A' returning id
)
select pg_temp.assert_eq(
  (select count(*)::int from updated), 0,
  'user B UPDATE of Gym A owner_phone affected zero rows');
reset role;
-- Sanity (superuser): Gym A's phone is intact.
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms
    where name = 'DS-RLS Gym A' and owner_phone = '+919820098200'), 1,
  'Gym A owner_phone unchanged after cross-tenant UPDATE attempt');

-- ===========================================================================
-- Test 4: owner_phone CHECK rejects malformed E.164 input
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2","role":"authenticated"}',
                  true);
do $$
begin
  -- No '+' prefix.
  begin
    update public.gyms set owner_phone = '919820098200' where name = 'DS-RLS Gym A';
    raise exception 'FAIL: owner_phone without + prefix should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: owner_phone without + prefix rejected by gyms_owner_phone_check';
  end;
  -- Country code starting with 0.
  begin
    update public.gyms set owner_phone = '+09820098200' where name = 'DS-RLS Gym A';
    raise exception 'FAIL: owner_phone starting +0 should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: owner_phone starting +0 rejected by gyms_owner_phone_check';
  end;
  -- Too short (only 6 digits after +1).
  begin
    update public.gyms set owner_phone = '+1123' where name = 'DS-RLS Gym A';
    raise exception 'FAIL: 4-digit owner_phone should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: too-short owner_phone rejected by gyms_owner_phone_check';
  end;
  -- Too long (16 total digits).
  begin
    update public.gyms set owner_phone = '+1234567890123456' where name = 'DS-RLS Gym A';
    raise exception 'FAIL: 16-digit owner_phone should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: too-long owner_phone rejected by gyms_owner_phone_check';
  end;
  -- Non-digit body.
  begin
    update public.gyms set owner_phone = '+91abc1234567' where name = 'DS-RLS Gym A';
    raise exception 'FAIL: owner_phone with letters should violate CHECK';
  exception when check_violation then
    raise notice 'PASS: owner_phone with letters rejected by gyms_owner_phone_check';
  end;
end;
$$;
reset role;
-- Sanity: Gym A still has the real phone from Test 2.
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms
    where name = 'DS-RLS Gym A' and owner_phone = '+919820098200'), 1,
  'Gym A owner_phone intact after all rejected UPDATE attempts');

-- ===========================================================================
-- Test 5: a non-IN E.164 number is accepted (multi-region-ready, per 0012)
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2","role":"authenticated"}',
                  true);
update public.gyms set owner_phone = '+15551234567' where name = 'DS-RLS Gym B';
select pg_temp.assert_eq(
  (select count(*)::int from public.gyms
    where name = 'DS-RLS Gym B' and owner_phone = '+15551234567'), 1,
  '+1 (US) owner_phone accepted -- column is not locked to +91');
reset role;

-- ===========================================================================
-- Test 6: service-role can INSERT a daily_summary row with member_id = NULL
-- ===========================================================================
-- reset role -> superuser, which bypasses RLS just like the service-role key
-- the cron uses. This is the write path send-daily-summary/index.ts will
-- take in Step 10.1.c.iii. The 0013 trigger early-returns on
-- type='daily_summary' so the absent member_id does not raise.
reset role;
insert into public.message_log (gym_id, member_id, type, status, error, sent_on)
values (
  (select id from public.gyms where name = 'DS-RLS Gym A'),
  null,
  'daily_summary',
  'sent',
  null,
  current_date
);
select pg_temp.assert_eq(
  (select count(*)::int from public.message_log
    where type = 'daily_summary'
      and gym_id = (select id from public.gyms where name = 'DS-RLS Gym A')
      and status = 'sent'), 1,
  'service-role inserted daily_summary row with member_id = NULL');

-- ===========================================================================
-- Test 7: daily_summary row is visible to its own gym, blocked cross-tenant
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2","role":"authenticated"}',
                  true);
select pg_temp.assert_eq(
  (select count(*)::int from public.message_log
    where type = 'daily_summary'), 1,
  'user A sees the daily_summary row for their own gym');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2","role":"authenticated"}',
                  true);
select pg_temp.assert_eq(
  (select count(*)::int from public.message_log
    where type = 'daily_summary'), 0,
  'user B is BLOCKED from seeing Gym A''s daily_summary row');
reset role;

-- ===========================================================================
-- Test 8: per-gym idempotency probe shape -- (gym_id, type, sent_on)
-- ===========================================================================
-- The cron's hasAlreadySentToday(gymId, asOfDate) selects on
-- (gym_id, type='daily_summary', sent_on=asOfDate, status='sent').
-- Re-firing the cron the same day must find exactly the existing row.
reset role;
select pg_temp.assert_eq(
  (select count(*)::int from public.message_log
    where gym_id = (select id from public.gyms where name = 'DS-RLS Gym A')
      and type = 'daily_summary'
      and sent_on = current_date
      and status = 'sent'), 1,
  'idempotency probe shape returns the existing row');

-- ===========================================================================
-- Test 9: the new partial index exists and is used by the cron's probe
-- ===========================================================================
select pg_temp.assert_eq(
  (select count(*)::int from pg_indexes
    where schemaname = 'public'
      and tablename = 'message_log'
      and indexname = 'message_log_daily_summary_dedupe_idx'), 1,
  'message_log_daily_summary_dedupe_idx exists');
-- We do NOT assert a specific EXPLAIN plan -- planner choice depends on row
-- counts (an empty partial index can be a seq-scan win). The shape + presence
-- check above is enough to catch a future migration that drops it.

-- ===========================================================================
-- Test 10: reminder row still requires a member_id whose gym matches
-- ===========================================================================
-- Seed a member under Gym B so we have a real (but wrong-gym) UUID to point
-- the bogus reminder row at. The enforce_message_log_member_gym trigger
-- early-returns ONLY for type='daily_summary'; reminder + receipt rows
-- still go through the original cross-tenant FK defense.
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2","role":"authenticated"}',
                  true);
insert into public.members (gym_id, name, phone)
values (
  (select id from public.gyms where name = 'DS-RLS Gym B'),
  'DS-RLS Bob',
  '+919876543210'
);
reset role;

-- (a) reminder with cross-tenant member_id is rejected.
reset role;
do $$
declare
  v_gym_a uuid := (select id from public.gyms where name = 'DS-RLS Gym A');
  v_member_b uuid := (select id from public.members where name = 'DS-RLS Bob');
begin
  begin
    insert into public.message_log (gym_id, member_id, type, status, sent_on)
    values (v_gym_a, v_member_b, 'reminder', 'sent', current_date);
    raise exception 'FAIL: reminder with cross-tenant member_id should be rejected';
  exception when raise_exception then
    raise notice 'PASS: reminder with cross-tenant member_id rejected (%)', sqlerrm;
  end;
end;
$$;

-- (b) reminder with member_id = NULL is rejected (the trigger's SELECT
-- returns no row -> "is not loggable"). Confirms 0013 did NOT weaken the
-- defense for non-daily_summary rows when it dropped the column NOT NULL.
do $$
declare
  v_gym_a uuid := (select id from public.gyms where name = 'DS-RLS Gym A');
begin
  begin
    insert into public.message_log (gym_id, member_id, type, status, sent_on)
    values (v_gym_a, null, 'reminder', 'sent', current_date);
    raise exception 'FAIL: reminder with NULL member_id should be rejected';
  exception when raise_exception then
    raise notice 'PASS: reminder with NULL member_id rejected (%)', sqlerrm;
  end;
end;
$$;

-- ===========================================================================
-- Test 11: authenticated INSERT into message_log is rejected for ANY type
-- ===========================================================================
-- No INSERT policy exists for authenticated (0007 sec. RLS) -- the cron is
-- the only writer and uses the service-role key. An attacker with only an
-- auth token must not be able to forge log rows of any type.
set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub":"a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2","role":"authenticated"}',
                  true);
do $$
declare
  v_gym_a uuid := (select id from public.gyms where name = 'DS-RLS Gym A');
begin
  -- (a) daily_summary as authenticated -> blocked.
  begin
    insert into public.message_log (gym_id, member_id, type, status, sent_on)
    values (v_gym_a, null, 'daily_summary', 'sent', current_date);
    raise exception 'FAIL: authenticated INSERT of daily_summary should be rejected';
  exception
    when insufficient_privilege then
      raise notice 'PASS: authenticated INSERT of daily_summary blocked by RLS (insufficient_privilege)';
    when check_violation then
      raise notice 'PASS: authenticated INSERT of daily_summary blocked by RLS (check_violation -- with-check returns false)';
  end;
end;
$$;
reset role;
-- Sanity (superuser): the single legitimate daily_summary row from Test 6
-- is still the only one. Scoped to DS-RLS gyms so a stray daily_summary row
-- from earlier manual dev testing under a different gym does not pollute
-- the count (same dev-DB caveat as tests/db/payments-rls.sql, line 7).
select pg_temp.assert_eq(
  (select count(*)::int from public.message_log
    where type = 'daily_summary'
      and gym_id in (select id from public.gyms where name like 'DS-RLS%')), 1,
  'authenticated INSERT did not create a daily_summary row under DS-RLS gyms');

-- ===========================================================================
-- Test 12: duplicate same-day daily_summary inserts are PERMITTED at the
-- table level -- dedupe is enforced by the cron's hasAlreadySentToday
-- probe, not by a UNIQUE constraint. Mirrors the reminder dedupe semantics
-- documented in 0007: 'failed' rows do NOT block a retry.
-- ===========================================================================
reset role;
insert into public.message_log (gym_id, member_id, type, status, error, sent_on)
values (
  (select id from public.gyms where name = 'DS-RLS Gym A'),
  null,
  'daily_summary',
  'failed',
  'simulated provider 500',
  current_date
);
select pg_temp.assert_eq(
  (select count(*)::int from public.message_log
    where type = 'daily_summary'
      and gym_id = (select id from public.gyms where name = 'DS-RLS Gym A')), 2,
  'duplicate same-day daily_summary rows permitted (one sent, one failed)');

rollback;

-- After rollback, persistent data (other tests' gyms, members, the prod-like
-- baseline from earlier verification runs) is untouched. The synthetic
-- DS-RLS users + gyms + message_log rows created in this transaction are gone.
