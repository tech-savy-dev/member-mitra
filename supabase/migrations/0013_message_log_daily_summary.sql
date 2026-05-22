-- 0013_message_log_daily_summary.sql
-- Step 10.1.c.ii schema: extend message_log so the Owner's Daily Summary cron
-- can write its audit + idempotency rows. See HANDOVER.md "Sub-step 10.1.c.ii"
-- and CLAUDE.md sec. 4 (Data Model).
--
-- 0007_message_log.sql shaped message_log around "one row per outbound
-- per-member message" (reminder, receipt). The daily_summary cron addressed
-- in Step 10.1.c sends ONE message per gym per day TO THE OWNER, with no
-- member context. The row still needs gym_id (for tenant isolation + RLS
-- + the partial dedupe index below) but has no corresponding members row
-- to point at.
--
-- Three coordinated changes:
--
--   1. Drop NOT NULL on member_id.
--      Every existing reminder + receipt insert already passes a real
--      member_id, so this is purely a permission grant for daily_summary
--      rows. Reminder + receipt rows continue to require member_id (the
--      enforce_message_log_member_gym trigger still raises if it is null
--      for those types -- the SELECT lookup just returns no rows).
--
--   2. Teach enforce_message_log_member_gym() to early-return on
--      type = 'daily_summary'.
--      The trigger keeps firing on every insert/update of the table but
--      skips the FK / cross-tenant defense only for daily_summary rows.
--      For those rows there is nothing to defend -- member_id is null by
--      design, and gym_id is still enforced by the existing RLS policy
--      (message_log_select_own_gym) on reads. Single trigger, single
--      source of truth, simplest rollback (re-run the original function
--      body from 0007).
--
--   3. Add a partial dedupe index on (gym_id, type, sent_on) where
--      type = 'daily_summary'.
--      processDailySummary.ts probes via hasAlreadySentToday(gymId,
--      asOfDate) with query shape
--        gym_id = ? AND type = 'daily_summary' AND sent_on = ?
--      The existing message_log_dedupe_idx (member_id, type, sent_on)
--      cannot serve this query because member_id is NOT in the predicate.
--      A partial index keyed on the actual predicate columns is far
--      smaller (one row per gym per day vs. one per member per day) and
--      makes the probe O(log n) without bloating the reminder-side dedupe
--      index that vastly outweighs the daily-summary one.
--
-- What this migration does NOT change:
--   * The type CHECK already includes 'daily_summary' (added in 0007).
--   * The 'sent' | 'failed' | 'skipped' status CHECK is unchanged.
--   * The RLS policy message_log_select_own_gym (gym_id = current_gym_id())
--     covers daily_summary rows for free -- they carry a gym_id.
--   * The service-role write path stays unchanged. Service role bypasses
--     RLS, and the trigger above explicitly permits the null member_id
--     for daily_summary rows.

alter table public.message_log
  alter column member_id drop not null;

comment on column public.message_log.member_id is
  'NULL only when type = ''daily_summary'' (owner-scoped message, no member context). Reminder + receipt rows MUST set member_id; the enforce_message_log_member_gym() trigger raises if those types reference a member that does not exist or belongs to a different gym.';

create or replace function public.enforce_message_log_member_gym()
returns trigger
language plpgsql
as $$
declare
  v_member_gym uuid;
begin
  -- daily_summary rows are owner-scoped (one message per gym per day) and
  -- carry no member_id. Skip the FK / cross-tenant defense; gym_id is
  -- still enforced by the message_log_select_own_gym RLS policy and the
  -- partial dedupe index added below.
  if new.type = 'daily_summary' then
    return new;
  end if;

  select gym_id into v_member_gym from public.members where id = new.member_id;
  if v_member_gym is null then
    raise exception 'member_id % is not loggable (does not exist or belongs to another gym)', new.member_id;
  end if;
  if v_member_gym <> new.gym_id then
    raise exception 'member_id % belongs to gym %, not message_log.gym_id %',
      new.member_id, v_member_gym, new.gym_id;
  end if;
  return new;
end;
$$;

-- Partial dedupe probe for the daily-summary cron. Predicate matches the
-- exact shape of src/lib/dailySummary/processDailySummary.ts ->
-- hasAlreadySentToday(gymId, asOfDate) -> the wired Supabase query in the
-- 10.1.c.iii edge function. Excludes reminder + receipt rows entirely.
create index message_log_daily_summary_dedupe_idx
  on public.message_log (gym_id, type, sent_on)
  where type = 'daily_summary';
