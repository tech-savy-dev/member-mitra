-- 0021_message_log_retention.sql
-- Nightly pg_cron job that purges message_log rows older than 90 days.
--
-- WHY this exists:
--
--   message_log is the highest-volume table in the system. At steady state
--   for 5k gyms × ~30 outbound messages/gym/month = ~150k rows/month, or
--   ~1.8M rows/year. Most rows are reminder + daily-summary entries whose
--   audit value tails off rapidly after a few weeks. Keeping a rolling
--   90-day window:
--
--     * Caps disk use at ~450k rows (~50-100 MB) regardless of how long
--       the product runs -- pushes the "DB full" trigger out indefinitely.
--     * Keeps query plans cheap on the (gym_id, sent_at desc) index by
--       holding the index small.
--     * Preserves the 30-90 day audit window that owners realistically
--       need ("did the renewal reminder fire on the 14th?").
--
-- TIER PORTABILITY (Free → Pro migration):
--
--   This migration is identical on Free and Pro. pg_cron + pg_net + the
--   DELETE pattern all work on both tiers. When the project upgrades to
--   Pro:
--
--     * The cron job keeps running on the same schedule -- no
--       reconfiguration.
--     * Pro removes the 7-day auto-pause, so cron firings stop being
--       skipped during quiet periods (this only matters pre-launch
--       anyway -- once gyms are active daily, the project never sleeps
--       on Free either).
--     * Pro's larger compute makes the chunked DELETE complete in
--       milliseconds instead of seconds. Either way, the chunked
--       pattern (LIMIT 50k per run) means a single transaction never
--       holds locks long enough to matter.
--
--   No follow-up migration is needed at any point during the Free → Pro
--   transition. The retention window can be tuned in place via:
--     ALTER FUNCTION public.purge_old_message_log() ...
--   without touching cron.
--
-- DESIGN NOTES:
--
--   * Chunked delete via a CTE + LIMIT. Each run caps at 50k rows so a
--     pathological backlog (say, a missed month) is cleared over N
--     nightly firings instead of one giant lock-holding transaction. At
--     steady-state traffic, daily backlog is ~5k rows, comfortably
--     under the chunk size.
--
--   * Dedicated (sent_at) index. The existing (gym_id, sent_at desc)
--     index is great for "show me this gym's recent messages" but
--     useless for a global "all rows older than X" scan. A bare
--     (sent_at) index keeps the DELETE selective.
--
--   * SECURITY DEFINER on the function. Cron already runs as superuser
--     (which bypasses RLS), but marking the function SECURITY DEFINER
--     means an operator can invoke it manually from Studio without
--     fighting the message_log INSERT/DELETE-denying policies.
--
--   * Schedule: 22:30 UTC = 04:00 IST. Off-peak for India, well before
--     the 09:30 IST send-reminders window starts (0008).

-- ---------------------------------------------------------------------
-- 1. Index that makes the retention DELETE selective.
-- ---------------------------------------------------------------------
create index if not exists message_log_sent_at_idx
  on public.message_log (sent_at);

comment on index public.message_log_sent_at_idx is
  'Drives the global retention DELETE (0021). Without this the daily purge would table-scan as the log grows.';

-- ---------------------------------------------------------------------
-- 2. Purge function. Chunked + bounded so a single run can never hold
--    locks long enough to interfere with the reminders cron.
-- ---------------------------------------------------------------------
create or replace function public.purge_old_message_log()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted        int := 0;
  v_chunk_size     constant int := 50000;
  v_retention_days constant int := 90;
begin
  with old as (
    select id
      from public.message_log
     where sent_at < now() - make_interval(days => v_retention_days)
     order by sent_at
     limit v_chunk_size
  )
  delete from public.message_log
   where id in (select id from old);

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.purge_old_message_log() from public;

comment on function public.purge_old_message_log() is
  'Nightly retention: deletes message_log rows older than 90 days, chunked at 50k rows per run. Invoked by the message-log-retention-daily cron job. SECURITY DEFINER so manual invocation from Studio works regardless of RLS.';

-- ---------------------------------------------------------------------
-- 3. Schedule. Replay-safe via unschedule-if-exists pattern matching
--    0008 / 0014.
-- ---------------------------------------------------------------------
create extension if not exists pg_cron;

do $migration$
declare
  v_jobid bigint;
begin
  select jobid into v_jobid
    from cron.job
   where jobname = 'message-log-retention-daily';
  if v_jobid is not null then
    perform cron.unschedule(v_jobid);
  end if;
end
$migration$;

select cron.schedule(
  'message-log-retention-daily',
  '30 22 * * *',
  'select public.purge_old_message_log();'
);
