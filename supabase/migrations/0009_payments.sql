-- 0009_payments.sql
-- Step 7.2 schema: payment ledger for Razorpay links + future cash/UPI rows.
-- See CLAUDE.md §4 ("payments (id, gym_id, member_id, amount, payment_gateway_id,
-- paid_on, plan_id)") and §12 step 7 ("Razorpay payment link generation + send
-- via WhatsApp" / step 8 webhook flips status to 'paid').
--
-- This table is the persistence target for the lib added in 7.1
-- (`src/lib/payments/`). It must capture every field the orchestrator in 7.3 +
-- the webhook in step 8 will need to (a) deduplicate retries, (b) reconcile
-- against Razorpay's id space, and (c) extend the member's membership when a
-- payment lands.
--
-- Schema notes the column names alone don't make obvious:
--
--   * amount_paise BIGINT, not numeric/decimal. We speak the smallest currency
--     unit at every layer (HANDOVER pattern #61, locked in 7.1). bigint covers
--     a single payment up to ~92 quadrillion paise -- safe for any plan price.
--
--   * status taxonomy ('pending','paid','expired','cancelled','failed') matches
--     Razorpay's payment_links resource states 1:1, plus 'cancelled' for
--     operator-initiated voids. The webhook in step 8 only ever transitions
--     into 'paid' or 'expired'; the others come from the 7.3 orchestrator.
--
--   * method taxonomy ('razorpay','cash','upi','other') is locked at the table
--     level to keep the cash flow (step 9) and any future direct-UPI integration
--     consistent. provider stays nullable for cash rows ('razorpay' for
--     gateway-backed ones); future Stripe support adds 'stripe' here without
--     touching method.
--
--   * provider_link_id is the Razorpay plink_* id (the dedupe target for the
--     webhook -- one Razorpay link, one row). provider_payment_id is the pay_*
--     id populated by the step-8 webhook. Both are nullable: cash rows have
--     neither; pending rows have only provider_link_id.
--
--   * reference_id is the orchestrator-computed idempotency key in 7.3
--     (deterministic: gym_id:member_id:plan_id:YYYY-MM). The unique partial
--     index on (gym_id, reference_id) means a re-trigger from the UI hits a
--     clean unique_violation that the orchestrator handles by returning the
--     existing short_url -- no second Razorpay call, no double-charge risk.
--
-- Idempotency strategy (locked in HANDOVER 7.1 planning, applied here):
--
--   1. payments_provider_link_id_uq: webhook can't double-mark a paid row.
--   2. payments_reference_id_uq (per-gym, partial on NOT NULL): orchestrator
--      re-runs collapse into the existing row.
--
--   Both indices are PARTIAL on `where ... is not null`. NULL values do not
--   conflict in unique indices regardless, but spelling it out makes the
--   intent unambiguous AND keeps the index tight when cash rows (no link id,
--   no reference id) eventually outnumber gateway rows in mature gyms.

create table public.payments (
  id                   uuid        primary key default gen_random_uuid(),
  gym_id               uuid        not null references public.gyms(id)    on delete cascade,
  member_id            uuid        not null references public.members(id) on delete cascade,
  -- ON DELETE SET NULL on plan_id mirrors members.plan_id (0005): historical
  -- payment rows survive plan deletion; the audit trail outlives the catalog.
  plan_id              uuid                 references public.plans(id)   on delete set null,
  amount_paise         bigint      not null check (amount_paise > 0),
  currency             text        not null default 'INR'
                                   check (currency ~ '^[A-Z]{3}$'),
  status               text        not null
                                   check (status in ('pending','paid','expired','cancelled','failed')),
  method               text                 check (method in ('razorpay','cash','upi','other')),
  provider             text        ,
  provider_link_id     text        ,
  provider_payment_id  text        ,
  short_url            text        ,
  reference_id         text        ,
  expires_at           timestamptz ,
  paid_on              date        ,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

comment on table public.payments is
  'Payment ledger. One row per Razorpay payment link OR cash receipt. Status transitions are owned by the orchestrator (7.3) and webhook (step 8).';
comment on column public.payments.amount_paise is
  'Smallest currency unit (paise for INR). Integer; UI converts at the boundary. bigint covers any plan price.';
comment on column public.payments.status is
  'pending (link generated, awaiting capture), paid (webhook confirmed), expired (link TTL elapsed), cancelled (operator voided), failed (gateway/orchestrator error).';
comment on column public.payments.method is
  'razorpay (gateway-backed link), cash (offline, step 9), upi (reserved for direct-UPI), other (catch-all).';
comment on column public.payments.provider is
  '''razorpay'' for gateway-backed rows; NULL for cash. Future gateways (stripe, etc.) extend this column, not the method enum.';
comment on column public.payments.provider_link_id is
  'Razorpay plink_* id. Dedupe target for the webhook -- one Razorpay link, one row.';
comment on column public.payments.provider_payment_id is
  'Razorpay pay_* id. Populated by the step-8 webhook on payment_link.paid.';
comment on column public.payments.reference_id is
  'Orchestrator-computed idempotency key (gym_id:member_id:plan_id:YYYY-MM). Unique per gym; lets re-triggers collapse into the existing row.';

-- Tenant scope (every query filters by gym_id via RLS). CLAUDE.md §3.1.
create index payments_gym_id_idx     on public.payments (gym_id);

-- "Recent payments for this member" lookups (UI in 7.4 + receipts in step 9).
create index payments_member_id_idx  on public.payments (member_id);

-- "Pending payments" dashboard tile (HANDOVER §"Known Open Items"). Filtered
-- queries on status='pending' will scan this index instead of the full table.
create index payments_status_idx     on public.payments (status);

-- Idempotency: one Razorpay link, one row. Webhook upserts safely on this key.
create unique index payments_provider_link_id_uq
  on public.payments (provider_link_id)
  where provider_link_id is not null;

-- Idempotency: orchestrator (7.3) builds reference_id deterministically per
-- (gym, member, plan, month). A re-click of "Send payment link" inside the same
-- month hits this constraint and the orchestrator handles it by reusing the
-- existing short_url.
create unique index payments_reference_id_uq
  on public.payments (gym_id, reference_id)
  where reference_id is not null;

create trigger payments_touch_updated_at
  before update on public.payments
  for each row execute function public.handle_updated_at();

-- ===========================================================================
-- RLS: gym owners get full CRUD on their own payments. The step-8 webhook
-- writes via the service-role key (RLS bypassed) so the table policies don't
-- need a service-role carve-out.
--
-- Why authenticated INSERT/UPDATE is allowed at all (vs message_log which is
-- service-role only): the 7.3 orchestrator runs inside an Edge Function with
-- the service role, BUT the 5.0 cash-receipt flow (step 9) writes from the UI
-- under the gym owner's session. We need the policies in place now so step 9
-- doesn't add policies on a live table.
-- ===========================================================================
alter table public.payments enable row level security;
alter table public.payments force  row level security;

create policy payments_select_own_gym
  on public.payments for select
  to authenticated
  using (gym_id = public.current_gym_id());

create policy payments_insert_own_gym
  on public.payments for insert
  to authenticated
  with check (gym_id = public.current_gym_id());

create policy payments_update_own_gym
  on public.payments for update
  to authenticated
  using      (gym_id = public.current_gym_id())
  with check (gym_id = public.current_gym_id());

create policy payments_delete_own_gym
  on public.payments for delete
  to authenticated
  using (gym_id = public.current_gym_id());

-- ===========================================================================
-- Cross-tenant FK defense (HANDOVER pattern #8 / #9). Two FKs (member_id,
-- plan_id) reference rows that carry their own gym_id; the FK alone only
-- proves existence, not co-tenancy. A bug in the orchestrator (or an attacker
-- with leaked UUIDs) writing payments.member_id = <Gym B member id> with
-- payments.gym_id = <Gym A id> would otherwise leave a half-cross-tenant row.
--
-- The BEFORE trigger re-reads each FK target under default SECURITY INVOKER --
-- if RLS hides the row from the caller, the trigger raises as if it doesn't
-- exist. Belt-and-braces equality check covers the case where service-role
-- writes bypass RLS but the caller still scrambled the ids.
-- ===========================================================================
create or replace function public.enforce_payments_member_plan_gym()
returns trigger
language plpgsql
as $$
declare
  v_member_gym uuid;
  v_plan_gym   uuid;
begin
  -- member_id is NOT NULL on the column; the select must find a row.
  select gym_id into v_member_gym from public.members where id = new.member_id;
  if v_member_gym is null then
    raise exception 'member_id % is not chargeable (does not exist or belongs to another gym)', new.member_id;
  end if;
  if v_member_gym <> new.gym_id then
    raise exception 'member_id % belongs to gym %, not payments.gym_id %',
      new.member_id, v_member_gym, new.gym_id;
  end if;

  -- plan_id is nullable -- cash receipts may have no plan attached, and
  -- ON DELETE SET NULL can null it post-hoc. Only validate when present.
  if new.plan_id is not null then
    select gym_id into v_plan_gym from public.plans where id = new.plan_id;
    if v_plan_gym is null then
      raise exception 'plan_id % is not chargeable (does not exist or belongs to another gym)', new.plan_id;
    end if;
    if v_plan_gym <> new.gym_id then
      raise exception 'plan_id % belongs to gym %, not payments.gym_id %',
        new.plan_id, v_plan_gym, new.gym_id;
    end if;
  end if;

  return new;
end;
$$;

create trigger payments_check_member_plan_gym
  before insert or update of member_id, plan_id, gym_id on public.payments
  for each row execute function public.enforce_payments_member_plan_gym();
