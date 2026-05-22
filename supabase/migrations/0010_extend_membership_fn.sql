-- 0010_extend_membership_fn.sql
-- Step 8.1: atomic "payment confirmed" SQL function for the razorpay-webhook
-- Edge Function. Flips a payments row to status='paid' AND extends the
-- member's current_expiry_date in a single round-trip / single transaction.
--
-- Why a SQL function instead of two separate supabase-js calls:
--
--   Supabase / PostgREST does not expose a way to wrap two UPDATEs in one
--   transaction from a single client call. We could do it with two requests
--   but a crash between them would leave a half-applied state -- the
--   payments row says 'paid' but the member's expiry never moved. Bundling
--   both writes in a server-side function gives us atomicity for free,
--   without needing a 2PC dance from Deno.
--
-- Inputs:
--
--   * p_payment_id          uuid  -- payments.id (resolved by the orchestrator)
--   * p_provider_payment_id text  -- Razorpay pay_* id from payload.payment.entity.id
--   * p_paid_on             date  -- today in IST (orchestrator computes)
--   * p_new_expiry          date  -- max(member.current_expiry_date, today) + plan.duration_days
--                                    (orchestrator computes; we don't recompute in SQL
--                                    so there's one source of truth for the math)
--
-- Idempotency guard:
--
--   The UPDATE includes `where status <> 'paid'`. If a concurrent webhook
--   re-fire flipped the row to 'paid' between our orchestrator's probe and
--   this call, the UPDATE matches zero rows and the function raises -- the
--   webhook handler then surfaces 5xx and Razorpay retries; the second
--   retry hits the orchestrator's `idempotent` short-circuit.
--
-- Security:
--
--   security definer + explicit search_path so a service-role caller doesn't
--   need direct table privileges. We REVOKE PUBLIC and only GRANT to
--   service_role -- gym owners have no path to call this function (the
--   Edge Function uses the service-role key).
--
-- Replay-safe: every statement is idempotent against a prior partial apply.

create or replace function public.apply_payment_paid(
  p_payment_id            uuid,
  p_provider_payment_id   text,
  p_paid_on               date,
  p_new_expiry            date
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member_id uuid;
begin
  if p_payment_id is null then
    raise exception 'apply_payment_paid: p_payment_id is null';
  end if;
  if p_provider_payment_id is null or length(p_provider_payment_id) = 0 then
    raise exception 'apply_payment_paid: p_provider_payment_id is required';
  end if;
  if p_paid_on is null then
    raise exception 'apply_payment_paid: p_paid_on is required';
  end if;
  if p_new_expiry is null then
    raise exception 'apply_payment_paid: p_new_expiry is required';
  end if;

  -- Flip the payments row first. The `where status <> 'paid'` guard means
  -- a parallel re-fire that beat us to it raises here -- safer than a
  -- best-effort no-op, since the caller can branch on the raise.
  update public.payments
     set status = 'paid',
         provider_payment_id = p_provider_payment_id,
         paid_on = p_paid_on
   where id = p_payment_id
     and status <> 'paid'
   returning member_id into v_member_id;

  if v_member_id is null then
    raise exception 'apply_payment_paid: payment % already paid or does not exist', p_payment_id;
  end if;

  -- Extend the member's expiry. The orchestrator already computed
  -- max(current_expiry_date, today) + duration_days, so we just assign.
  update public.members
     set current_expiry_date = p_new_expiry
   where id = v_member_id;
end;
$$;

comment on function public.apply_payment_paid(uuid, text, date, date) is
  'Step 8.1 atomic apply: flips a payments row to paid and bumps the member''s expiry date. Called by the razorpay-webhook Edge Function under the service role.';

-- Lock down: only the service role (used by the webhook) can invoke this.
-- Gym owners hit the table only via RLS-gated REST, never this function.
revoke all on function public.apply_payment_paid(uuid, text, date, date) from public;
grant execute on function public.apply_payment_paid(uuid, text, date, date) to service_role;
