-- 0008_send_reminders_cron.sql
-- Step 6.3: schedule the send-reminders Edge Function via pg_cron + pg_net.
--
-- Retry semantics -- option (b) decided from HANDOVER §"Open Decisions":
--   Fire every hour and let the existing idempotency probe in
--   src/lib/reminders/processReminders.ts skip already-sent members. The
--   alternative -- once a day at 09:30 IST + a noon-only "failed" retry --
--   needs a second cron command, a second predicate, and a way to find
--   failed rows from the previous run. Hourly firings get retry-for-free
--   because the probe filters status='sent'; failed/skipped rows do NOT
--   block a later run (HANDOVER 6.2 §"Decisions worth remembering").
--   Cost: ~11 extra near-empty SELECTs/day. Revisit only if WhatsApp 5xx
--   becomes a measurable cost or pg_net pressure shows up in Studio.
--
-- Secrets stay out of this file (CLAUDE.md §7). The cron body reads URL +
-- service-role JWT from Postgres GUCs at runtime:
--   app.settings.send_reminders_url
--   app.settings.service_role_key
-- scripts/setup-cron.sh provisions both via ALTER DATABASE, which persists
-- the values for the named DB across sessions. Re-run after every
-- `supabase db reset` (those drop database-level GUCs along with the data).
--
-- current_setting(name, true) -- the trailing `true` returns NULL if the
-- GUC is missing rather than raising. With coalesce(...,'') we degrade to a
-- 401 from the Edge Function (clear in cron.job_run_details) instead of a
-- failing SQL transaction; the next hourly firing recovers once the
-- operator has run setup-cron.sh.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Migration is replay-safe: drop any prior job with our name before
-- re-scheduling. Necessary because cron.schedule errors on duplicate names
-- and `supabase db reset` re-applies migrations against a fresh cluster
-- where the prior schedule may or may not still exist (depending on whether
-- cron.* survives the reset, which varies by Supabase CLI version).
do $migration$
declare
  v_jobid bigint;
begin
  select jobid into v_jobid from cron.job where jobname = 'send-reminders-hourly';
  if v_jobid is not null then
    perform cron.unschedule(v_jobid);
  end if;
end
$migration$;

-- Schedule: minute 0 of every hour from 04:00 to 15:00 UTC.
-- IST = UTC+5:30, so the window is 09:30 IST through 20:30 IST -- 12
-- firings across the gym's business day. First firing reaches members
-- before 10 am IST (when reminders are most actionable); later firings
-- act as transparent retries for any transient AiSensy 5xx.
select cron.schedule(
  'send-reminders-hourly',
  '0 4-15 * * *',
  $cmd$
    select net.http_post(
      url := current_setting('app.settings.send_reminders_url', true),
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
  'Recurring jobs. v1: send-reminders-hourly (Step 6). Step 10 will add owner daily-summary.';
comment on extension pg_net is
  'Async outbound HTTP from Postgres. Used by pg_cron to POST our Edge Functions.';
