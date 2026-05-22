-- 0014_daily_summary_cron.sql
-- Step 10.1.d: schedule the send-daily-summary Edge Function via pg_cron +
-- pg_net. Sibling of 0008_send_reminders_cron.sql -- same shape, same GUC
-- discipline, same dependency on the extensions provisioned there.
--
-- Schedule -- option locked in HANDOVER.md "Sub-step 10.1.d":
--   '30 15 * * *' -- 15:30 UTC every day = 21:00 IST every day.
--   IST = UTC + 5:30, and the Owner's Daily Summary is an "end of business
--   day" report; 21:00 IST lands after the last typical gym slot closes but
--   before owners go to sleep, mirroring the product's "you check it once
--   on your phone before bed" use-case. Daily (not Mon-Sat) because the
--   orchestrator's hasActivity flag already short-circuits zero-activity
--   gyms (Sunday-with-no-signups-and-no-payments is a no-op skip, not a
--   noise source).
--
-- Idempotency / retry semantics:
--   Once-a-day at 21:00 IST is intentionally a single firing -- no hourly
--   retry like 0008. The cron's idempotency guard is the partial dedupe
--   index added in 0013 (message_log_daily_summary_dedupe_idx) plus
--   processDailySummary.hasAlreadySentToday(). If the 21:00 firing fails
--   wholesale (pg_net 5xx, edge function 5xx) ops backfills via
--     curl -X POST '<url>?date=YYYY-MM-DD' -H 'Authorization: Bearer <SRK>'
--   The ?date= override is regex + Date.UTC validated in the edge function
--   so a malformed date is rejected with 400 before it touches the DB.
--
-- Secrets stay out of this file (CLAUDE.md sec. 7). The cron body reads
--   app.settings.send_daily_summary_url  -- this migration's NEW GUC
--   app.settings.service_role_key        -- already provisioned by 0008
-- via current_setting(name, true); the trailing `true` returns NULL on a
-- missing GUC rather than raising, so a freshly reset DB degrades to a 401
-- from the Edge Function (visible in cron.job_run_details) instead of a
-- failed SQL transaction. The next firing recovers once an operator has
-- run scripts/setup-cron.sh.
--
-- pg_cron + pg_net are CREATE-EXTENSION-IF-NOT-EXISTS in 0008. Re-asserting
-- them here is a no-op on a normal in-order migration replay, but lets this
-- migration stand alone if a future ops run cherry-picks 0014 onto a DB
-- where 0008 was somehow rolled back. Cheap insurance.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Migration is replay-safe: drop any prior job with our name before
-- re-scheduling. Same shape as 0008's guard. Necessary because cron.schedule
-- errors on duplicate names and `supabase db reset` re-applies migrations
-- against a fresh cluster where the prior schedule may or may not still
-- exist (varies by Supabase CLI version's treatment of the cron schema).
do $migration$
declare
  v_jobid bigint;
begin
  select jobid into v_jobid from cron.job where jobname = 'send-daily-summary';
  if v_jobid is not null then
    perform cron.unschedule(v_jobid);
  end if;
end
$migration$;

-- Schedule: minute 30 of hour 15 UTC every day = 21:00 IST every day.
-- Single firing; the dedupe index in 0013 + the hasAlreadySentToday probe
-- in processDailySummary make a re-fired job a no-op, so manual backfill
-- via ?date=YYYY-MM-DD is also safe.
select cron.schedule(
  'send-daily-summary',
  '30 15 * * *',
  $cmd$
    select net.http_post(
      url := current_setting('app.settings.send_daily_summary_url', true),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || coalesce(current_setting('app.settings.service_role_key', true), '')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 55000
    );
  $cmd$
);

comment on extension pg_cron is
  'Recurring jobs. v1: send-reminders-hourly (Step 6), send-daily-summary (Step 10.1).';
