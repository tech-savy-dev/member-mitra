-- 0007_message_log.sql
-- Step 6.2 schema: WhatsApp message audit + idempotency log.
-- See CLAUDE.md sec. 4 (`message_log (id, gym_id, member_id, type, status,
-- sent_at, error)`) and sec. 12 step 6 (reminder cron MUST batch + be
-- idempotent so re-firing pg_cron the same day doesn't double-send).
--
-- The cron in supabase/functions/send-reminders queries this table BEFORE
-- each send with predicate
--     status = 'sent' AND member_id = ? AND type = 'reminder' AND sent_on = today
-- and skips when a row matches. That keeps the per-day uniqueness semantics
-- without a UNIQUE constraint -- 'failed' rows do NOT block a later retry,
-- which is what we want for the hourly re-fire retry pattern documented in
-- HANDOVER §"Open Decisions / Cron retry semantics".
--
-- Why sent_on as a separate DATE column (vs sent_at::date in the predicate):
--   1. The "calendar day" we dedupe on is the GYM's local day, not UTC. For
--      v1 every gym is IST; for v2 (multi-region) the cron computes its own
--      "today" per gym timezone and writes it. Storing the column we
--      dedupe on means the JS predicate and the SQL predicate read the
--      exact same value -- no AT TIME ZONE drift between them.
--   2. A btree index on (member_id, type, sent_on) is faster + simpler than
--      an expression index on (sent_at AT TIME ZONE 'Asia/Kolkata')::date.

create table public.message_log (
  id                  uuid        primary key default gen_random_uuid(),
  gym_id              uuid        not null references public.gyms(id) on delete cascade,
  member_id           uuid        not null references public.members(id) on delete cascade,
  type                text        not null check (type in ('reminder', 'receipt', 'daily_summary')),
  status              text        not null check (status in ('sent', 'failed', 'skipped')),
  error               text        ,
  provider_message_id text        ,
  -- Wall-clock when the cron processed this row (audit).
  sent_at             timestamptz not null default now(),
  -- Gym-local calendar day -- the dedupe key. Defaults to IST for v1.
  sent_on             date        not null default (now() at time zone 'Asia/Kolkata')::date,
  created_at          timestamptz not null default now()
);

comment on table public.message_log is
  'Audit + idempotency log for outbound WhatsApp messages. Service-role only writes; gym owners can read their own rows.';
comment on column public.message_log.type is
  'reminder (expiry cron), receipt (payment confirmation), daily_summary (owner end-of-day).';
comment on column public.message_log.status is
  'sent (provider accepted), failed (provider error -- retry candidate), skipped (idempotent dedupe match).';
comment on column public.message_log.sent_on is
  'Gym-local calendar day (Asia/Kolkata for v1). Dedupe key; the cron skips a member whose status=sent row exists for the same (type, sent_on).';

-- Tenant scope (every query filters by gym_id via RLS). CLAUDE.md §3.1.
create index message_log_gym_id_idx on public.message_log (gym_id);

-- Dedupe lookup the cron runs before each send -- highly selective on
-- (member_id, type, sent_on), and we also filter by status='sent' in the
-- query, but status on the index isn't worth the bloat for 3 distinct values.
create index message_log_dedupe_idx on public.message_log (member_id, type, sent_on);

-- "Show recent messages for this gym" UI (future): order by sent_at desc.
create index message_log_gym_sent_at_idx on public.message_log (gym_id, sent_at desc);

-- ===========================================================================
-- RLS: gym owners SELECT their own rows. Writes are service-role only -- the
-- cron uses the service-role key (which bypasses RLS) and no UI ever inserts
-- here. CLAUDE.md §7: service-role only inside edge functions.
-- ===========================================================================
alter table public.message_log enable row level security;
alter table public.message_log force row level security;

create policy message_log_select_own_gym
  on public.message_log for select
  to authenticated
  using (gym_id = public.current_gym_id());

-- No INSERT / UPDATE / DELETE policies for authenticated. Only the edge
-- function (service role) writes here; the role bypasses RLS so it doesn't
-- need a policy. An attacker with only an auth token cannot forge logs.

-- ===========================================================================
-- Cross-tenant FK defense. Same pattern as enforce_member_plan_same_gym in
-- 0005: the FK only verifies the referenced row exists, not that it belongs
-- to the same gym. A bug in the cron (or a future UI insert) that wires
-- member_id across tenants would otherwise silently log to the wrong gym.
-- BEFORE trigger re-checks under default SECURITY INVOKER -- if the caller
-- can't SELECT the member, the member effectively doesn't exist.
-- ===========================================================================
create or replace function public.enforce_message_log_member_gym()
returns trigger
language plpgsql
as $$
declare
  v_member_gym uuid;
begin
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

create trigger message_log_check_member_gym
  before insert or update of member_id, gym_id on public.message_log
  for each row execute function public.enforce_message_log_member_gym();
