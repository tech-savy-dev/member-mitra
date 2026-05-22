// Pure orchestrator for the offline-cash "record cash payment" flow (Step 9.1).
//
// Mirror of `src/lib/payments.ts` (the Razorpay send-link orchestrator) but
// strictly simpler -- no gateway round-trip, no reference_id idempotency, no
// race-recovery branch. Owns:
//   1. Resolving the member / plan / gym triple under the caller's gym scope.
//   2. Computing the new expiry in JS: max(member.current_expiry_date, today)
//      + plan.duration_days, today = IST (pattern #69, #79).
//   3. Calling the injected `recordCashPayment` dep, which in production wraps
//      the SQL function `record_cash_payment_paid()` from migration 0011 --
//      one transaction that INSERTs a paid cash row AND advances the member's
//      expiry. The orchestrator does NOT split this into two RPCs.
//   4. Optionally sending the `cash_receipt` WhatsApp template to the member's
//      phone. Failure here is non-fatal -- the payment row + expiry bump
//      already landed, so we surface a warning to the operator (mirrors the
//      WhatsApp-failure path in sendPaymentLink).
//
// Pure in the sense that every side effect (DB reads, RPC write, WhatsApp) is
// supplied by the caller as deps. Mirrors pattern #28 (callback-deps) + #66
// (per-side-effect Deps). The UI glue at `src/lib/recordCashPayment.ts`
// (incoming in 9.1.c) will wire real supabase-js / sendMessage implementations.
//
// SECURITY note: the cash flow runs under the AUTHENTICATED gym owner's
// session -- there is NO Edge Function step here. RLS + the inline
// current_gym_id() gate inside record_cash_payment_paid() form the tenant
// barrier. Nothing in this file should ever ship the service-role key.
//
// AiSensy template: `cash_receipt` must exist in the AiSensy dashboard before
// any production send. 1 ordered param: {{1}} = formatted amount (e.g. "₹1,500").

import {
  type MessageTemplate,
  type MessagingEnv,
  type MessagingError,
  type MessagingResult,
  type Recipient,
  type SentMessage,
} from './messaging/index.ts';
import { addDaysYMD, istTodayYMD, pickLaterYMD } from './webhooks/razorpay.ts';

export const CASH_RECEIPT_TEMPLATE_NAME = 'cash_receipt';

export type RecordCashPaymentInput = {
  gymId: string;
  memberId: string;
  planId: string;
};

// Narrow projection of the FK targets. Glue layer projects just these columns
// so the orchestrator can run anywhere without dragging the whole row.
//
// `current_expiry_date` IS required here (unlike the Razorpay orchestrator's
// MemberRow) -- we need it to compute the new expiry in JS. Nullable because
// brand-new members can be unassigned until their first payment.
export type MemberRow = {
  id: string;
  gym_id: string;
  name: string;
  phone: string;
  current_expiry_date: string | null;
};

export type PlanRow = {
  id: string;
  gym_id: string;
  name: string;
  duration_days: number;
  // Whole units of the owning gym's currency. Orchestrator multiplies by 100
  // at the RPC boundary -- pattern #61 (smallest currency unit at every layer
  // below this conversion).
  price: number;
};

export type GymRow = {
  id: string;
  currency: string;
};

export type RecordCashPaymentRpcInput = {
  gymId: string;
  memberId: string;
  planId: string;
  amountPaise: number;
  currency: string;
  paidOn: string;       // YYYY-MM-DD (IST)
  newExpiry: string;    // YYYY-MM-DD
};

export type RecordCashPaymentDeps = {
  messagingEnv: MessagingEnv;

  // Tenant-scoped lookups. Under the gym owner's session, RLS already
  // restricts these reads to the caller's gym -- the explicit `gymId` filter
  // is defense in depth (caught a class of bugs in step 7).
  fetchMember: (gymId: string, memberId: string) => Promise<MemberRow | null>;
  fetchPlan: (gymId: string, planId: string) => Promise<PlanRow | null>;
  fetchGym: (gymId: string) => Promise<GymRow | null>;

  // Atomic write: INSERT cash payment row + UPDATE member.current_expiry_date
  // in one transaction. Glue (9.1.c) wires this to the SQL function
  // `record_cash_payment_paid` from migration 0011. Tests pass a vi.fn().
  // Throws on failure (RPC error, constraint violation, tenant-gate raise);
  // the orchestrator turns thrown errors into a `record_failed` result.
  recordCashPayment: (input: RecordCashPaymentRpcInput) => Promise<{ paymentId: string }>;

  // Vendor-neutral messaging dispatcher from step 6.1. Edge-function-style
  // injection so tests drive every outcome without AiSensy.
  sendMessage: (
    env: MessagingEnv,
    to: Recipient,
    template: MessageTemplate,
  ) => Promise<MessagingResult<SentMessage>>;

  // "Now" -- the orchestrator computes IST today from this. Production passes
  // `() => new Date()`; tests pass a fixed Date so paidOn / newExpiry are
  // deterministic.
  now?: () => Date;
};

export type RecordCashPaymentOk = {
  ok: true;
  paymentId: string;
  paidOn: string;       // YYYY-MM-DD (IST)
  newExpiry: string;    // YYYY-MM-DD
  amountPaise: number;
  currency: string;
  whatsappSent: boolean;
  whatsappError: { code: MessagingError['code']; message: string } | null;
};

export type RecordCashPaymentErrCode =
  | 'invalid_input'
  | 'member_not_found'
  | 'plan_not_found'
  | 'gym_not_found'
  | 'plan_member_gym_mismatch'
  | 'record_failed';

export type RecordCashPaymentErr = {
  ok: false;
  code: RecordCashPaymentErrCode;
  message: string;
};

export type RecordCashPaymentResult = RecordCashPaymentOk | RecordCashPaymentErr;

export async function recordCashPayment(
  deps: RecordCashPaymentDeps,
  input: RecordCashPaymentInput,
): Promise<RecordCashPaymentResult> {
  if (!input.gymId?.trim() || !input.memberId?.trim() || !input.planId?.trim()) {
    return {
      ok: false,
      code: 'invalid_input',
      message: 'gymId, memberId, and planId are required.',
    };
  }

  const [member, plan, gym] = await Promise.all([
    deps.fetchMember(input.gymId, input.memberId),
    deps.fetchPlan(input.gymId, input.planId),
    deps.fetchGym(input.gymId),
  ]);

  if (!member) {
    return { ok: false, code: 'member_not_found', message: 'Member not found in this gym.' };
  }
  if (!plan) {
    return { ok: false, code: 'plan_not_found', message: 'Plan not found in this gym.' };
  }
  if (!gym) {
    return { ok: false, code: 'gym_not_found', message: 'Gym not found.' };
  }
  // Belt-and-braces co-tenancy check. RLS + the SQL function's inline
  // current_gym_id() gate both reject cross-gym ids; this branch gives a
  // clean error code before the RPC instead of bubbling a DB-level raise.
  if (member.gym_id !== input.gymId || plan.gym_id !== input.gymId) {
    return {
      ok: false,
      code: 'plan_member_gym_mismatch',
      message: 'Member or plan does not belong to the requested gym.',
    };
  }

  const now = deps.now?.() ?? new Date();
  const todayYMD = istTodayYMD(now);
  // pickLaterYMD: if member.current_expiry_date is in the future, extend from
  // there so they don't lose days they already paid for. If it's in the past
  // (or null), extend from today.
  const base = pickLaterYMD(member.current_expiry_date, todayYMD);
  const newExpiry = addDaysYMD(base, plan.duration_days);
  const amountPaise = Math.round(plan.price * 100);

  let paymentId: string;
  try {
    const result = await deps.recordCashPayment({
      gymId: input.gymId,
      memberId: input.memberId,
      planId: input.planId,
      amountPaise,
      currency: gym.currency,
      paidOn: todayYMD,
      newExpiry,
    });
    paymentId = result.paymentId;
  } catch (e) {
    return {
      ok: false,
      code: 'record_failed',
      message: e instanceof Error ? e.message : 'Failed to record cash payment.',
    };
  }

  // WhatsApp send is the final, non-fatal step. The DB write has already
  // landed; surface the failure to the operator but don't roll back.
  const amountText = formatAmountForTemplate(amountPaise, gym.currency);
  const template: MessageTemplate = {
    name: CASH_RECEIPT_TEMPLATE_NAME,
    parameters: [amountText],
  };
  const messageResult = await deps.sendMessage(
    deps.messagingEnv,
    { phone: member.phone, name: member.name },
    template,
  );

  return {
    ok: true,
    paymentId,
    paidOn: todayYMD,
    newExpiry,
    amountPaise,
    currency: gym.currency,
    whatsappSent: messageResult.ok,
    whatsappError: messageResult.ok
      ? null
      : { code: messageResult.error.code, message: messageResult.error.message },
  };
}

// Inlined to keep this file portable (mirrors the helper in src/lib/payments.ts
// -- pattern: any orchestrator that may run in Deno gets its own formatter so
// the bundle doesn't pull in src/utils).
function formatAmountForTemplate(amountPaise: number, currency: string): string {
  const whole = Math.round(amountPaise / 100);
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const grouped = new Intl.NumberFormat(locale, {
    useGrouping: true,
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  }).format(whole);
  if (currency === 'INR') return `₹${grouped}`;
  return `${currency} ${grouped}`;
}
