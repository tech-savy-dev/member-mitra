-- 0011_cash_payment_fn.sql
-- Step 9.1: atomic "record cash payment" SQL function for the offline-cash
-- flow. Inserts a new payments row with status='paid', method='cash', AND
-- advances the member's current_expiry_date in a SINGLE transaction.
--
-- Why a SQL function instead of two supabase-js calls from the browser:
--
--   The orchestrator-from-Deno argument from 0010 still applies -- two writes
--   are not transactional across PostgREST calls. A crash between them would
--   leave a `paid` cash row WITHOUT the corresponding expiry bump (member is
--   owed days they paid for). Bundling both writes inside one server-side
--   function gives us atomicity for free.
--
-- DIFFERENT from apply_payment_paid (0010 / step 8.1):
--
--   * apply_payment_paid FLIPS an existing pending Razorpay row to paid.
--     It runs under the service-role key inside the razorpay-webhook Edge
--     Function. Gym owners have NO grant on it.
--
--   * record_cash_payment_paid INSERTS a brand-new cash row. It runs under
--     the AUTHENTICATED gym owner's session (RLS-scoped). The Edge Function
--     path is unused here -- the browser calls this RPC directly. SECURITY
--     DEFINER lets us bypass RLS for the INSERT + member UPDATE, but we
--     re-prove tenant ownership inline via current_gym_id() so a leaked
--     UUID from another gym still raises.
--
-- Why we DELIBERATELY did NOT extend apply_payment_paid:
--
--   The two functions need different grants (service_role vs authenticated)
--   and different inputs (no provider_payment_id for cash). Forking them
--   keeps the call sites clean and prevents accidental grant widening on the
--   webhook function (see HANDOVER 8.1 known-items: "DO NOT widen the grants
--   on apply_payment_paid").
--
-- Inputs:
--
--   * p_gym_id        uuid    -- payments.gym_id. MUST equal current_gym_id().
--   * p_member_id     uuid    -- payments.member_id. MUST belong to p_gym_id.
--   * p_plan_id       uuid    -- payments.plan_id. MUST belong to p_gym_id.
--                                Required: cash receipts always link a plan in
--                                v1 (no partial cash; see HANDOVER 9.1 OOS).
--   * p_amount_paise  bigint  -- whole-currency-unit * 100. CHECK > 0.
--   * p_currency      text    -- ISO 3-letter, schema-validated.
--   * p_paid_on       date    -- today in IST (orchestrator computes).
--   * p_new_expiry    date    -- max(member.current_expiry_date, today) +
--                                plan.duration_days (orchestrator computes;
--                                we don't recompute in SQL -- pattern #79).
--
-- Returns: the inserted payments.id, so the orchestrator can echo it back to
--          the dialog for receipt-rendering / future "view receipt" flows.
--
-- Security:
--
--   security definer + explicit search_path so the authenticated caller does
--   not need direct privileges on members.UPDATE (RLS would let them anyway,
--   but the DEFINER context gives us the atomicity guarantee even if RLS is
--   ever tightened later).
--
--   The inline current_gym_id() check is the load-bearing tenant gate:
--   SECURITY DEFINER runs as the function owner (postgres) and bypasses RLS,
--   so an attacker who got hold of another gym's UUIDs and called this RPC
--   would have a clean path WITHOUT this check. With the check, the function
--   raises before touching the table.
--
--   service_role calling this function gets current_gym_id() = NULL (auth.uid
--   is NULL under service-role) -- the gate raises. That's deliberate: the
--   webhook path uses apply_payment_paid, not this function.

create or replace function public.record_cash_payment_paid(
  p_gym_id        uuid,
  p_member_id     uuid,
  p_plan_id       uuid,
  p_amount_paise  bigint,
  p_currency      text,
  p_paid_on       date,
  p_new_expiry    date
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_gym_id uuid;
  v_payment_id    uuid;
begin
  -- Null / shape guards. Mirrors apply_payment_paid (0010): a programming bug
  -- in the orchestrator surfaces as a clean raise rather than bubbling up a
  -- constraint violation deep in the call.
  if p_gym_id is null then
    raise exception 'record_cash_payment_paid: p_gym_id is required';
  end if;
  if p_member_id is null then
    raise exception 'record_cash_payment_paid: p_member_id is required';
  end if;
  if p_plan_id is null then
    raise exception 'record_cash_payment_paid: p_plan_id is required';
  end if;
  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'record_cash_payment_paid: p_amount_paise must be positive';
  end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' then
    raise exception 'record_cash_payment_paid: p_currency must be a 3-letter ISO code';
  end if;
  if p_paid_on is null then
    raise exception 'record_cash_payment_paid: p_paid_on is required';
  end if;
  if p_new_expiry is null then
    raise exception 'record_cash_payment_paid: p_new_expiry is required';
  end if;

  -- Tenant gate. SECURITY DEFINER bypasses RLS, so we MUST re-prove the
  -- caller owns p_gym_id. current_gym_id() runs in the caller's session
  -- (uses auth.uid()), so this returns the gym of the JWT-bearing user, not
  -- the function owner.
  v_caller_gym_id := public.current_gym_id();
  if v_caller_gym_id is null then
    raise exception 'record_cash_payment_paid: no authenticated gym in current session';
  end if;
  if v_caller_gym_id <> p_gym_id then
    raise exception 'record_cash_payment_paid: caller gym % does not match requested gym %',
      v_caller_gym_id, p_gym_id;
  end if;

  -- Cross-gym FK defense (matches the BEFORE-INSERT trigger on payments).
  -- The trigger would also raise, but doing the check here gives a cleaner
  -- error message AND prevents extending a non-owned member via the second
  -- UPDATE below.
  if not exists (
    select 1 from public.members where id = p_member_id and gym_id = p_gym_id
  ) then
    raise exception 'record_cash_payment_paid: member % not in gym %', p_member_id, p_gym_id;
  end if;
  if not exists (
    select 1 from public.plans where id = p_plan_id and gym_id = p_gym_id
  ) then
    raise exception 'record_cash_payment_paid: plan % not in gym %', p_plan_id, p_gym_id;
  end if;

  -- Insert the cash payment row. status='paid' from the start; no pending
  -- transition. provider_link_id / provider_payment_id / short_url /
  -- reference_id / expires_at all NULL (cash has no gateway artifacts).
  -- The partial unique index on (gym_id, reference_id) ignores NULLs, so
  -- multiple cash rows for the same member in the same month coexist (per
  -- HANDOVER 9.1: "no reference_id idempotency for cash; each click is
  -- intentional").
  insert into public.payments (
    gym_id, member_id, plan_id,
    amount_paise, currency,
    status, method, provider,
    paid_on
  ) values (
    p_gym_id, p_member_id, p_plan_id,
    p_amount_paise, p_currency,
    'paid', 'cash', null,
    p_paid_on
  ) returning id into v_payment_id;

  -- Extend the member's expiry. Math computed by the orchestrator
  -- (max(current_expiry_date, today) + plan.duration_days) -- this function
  -- is the atomic-write boundary only, not the source of truth for the
  -- expiry math (pattern #79).
  update public.members
     set current_expiry_date = p_new_expiry
   where id = p_member_id;

  return v_payment_id;
end;
$$;

comment on function public.record_cash_payment_paid(uuid, uuid, uuid, bigint, text, date, date) is
  'Step 9.1 atomic cash payment record: INSERTs a paid cash payments row and bumps the member''s expiry date in one transaction. Callable by authenticated gym owners under their own gym scope (RLS-equivalent via inline current_gym_id() check).';

-- Lock it down: gym owners (authenticated role) can invoke. service_role does
-- NOT call this function -- the webhook path uses apply_payment_paid instead.
revoke all on function public.record_cash_payment_paid(uuid, uuid, uuid, bigint, text, date, date) from public;
grant execute on function public.record_cash_payment_paid(uuid, uuid, uuid, bigint, text, date, date) to authenticated;
