// Pure orchestrator for the "send payment link" flow. Owns:
//   1. Resolving the member / plan / gym triple under the caller's gym scope.
//   2. Computing a deterministic reference_id (gym:member:plan:YYYY-MM in IST)
//      so re-triggers in the same calendar month collapse into one row.
//   3. Reuse-path: an existing pending+unexpired row short-circuits before any
//      Razorpay call -- no second link, no second WhatsApp send.
//   4. Otherwise: create a Razorpay link, insert a fresh `pending` payments
//      row, recover from a parallel `unique_violation` by re-fetching the
//      racing row, and finally hand a vendor-neutral WhatsApp template to
//      sendMessage().
//   5. WhatsApp failure does NOT roll back the DB row -- the webhook in step 8
//      can still confirm payment; the operator sees the error and can retry.
//
// Pure in the sense that every side effect (DB reads, DB inserts, Razorpay,
// WhatsApp) is supplied by the caller as deps. Mirrors the processReminders
// pattern (#28) so vitest can drive every branch without Supabase or real
// HTTP, and the edge function wires real implementations.
//
// IMPORTANT: this is the orchestrator at `src/lib/payments.ts` (flat file).
// It is NOT the same module as `src/lib/payments/index.ts` -- that file is the
// vendor-neutral driver/dispatcher from step 7.1 (generatePaymentLink).
// Step 7.3 orchestrator calls into the 7.1 dispatcher via the injected
// `generatePaymentLink` dep below.
//
// AiSensy template: `payment_link` must exist in the AiSensy dashboard before
// any production send. 3 ordered params: {{1}}=member name, {{2}}=formatted
// amount (e.g. "₹1,500"), {{3}}=Razorpay short_url.

import {
  type MessageTemplate,
  type MessagingEnv,
  type MessagingError,
  type MessagingResult,
  type Recipient,
  type SentMessage,
} from './messaging/index.ts';
import {
  type PaymentLink,
  type PaymentLinkRequest,
  type PaymentRecipient,
  type PaymentsEnv,
  type PaymentsError,
  type PaymentsResult,
} from './payments/index.ts';

export const PAYMENT_LINK_TEMPLATE_NAME = 'payment_link';
export const DEFAULT_PAYMENT_LINK_TTL_HOURS = 24;

export type SendPaymentLinkInput = {
  gymId: string;
  memberId: string;
  planId: string;
};

// Narrow projections of the FK targets. Edge function projects just these
// columns so the orchestrator can run in Deno without dragging the whole row.
export type MemberRow = {
  id: string;
  gym_id: string;
  name: string;
  phone: string;
  email: string | null;
};

export type PlanRow = {
  id: string;
  gym_id: string;
  name: string;
  duration_days: number;
  // Whole units of the owning gym's currency (gyms.currency) per
  // migration 0006. Orchestrator multiplies by 100 at the Razorpay boundary
  // -- HANDOVER pattern #61: paise at every layer below this conversion.
  price: number;
};

export type GymRow = {
  id: string;
  currency: string;
};

export type ExistingPaymentRow = {
  id: string;
  status: string;
  short_url: string | null;
  expires_at: string | null;
};

export type PaymentInsert = {
  gym_id: string;
  member_id: string;
  plan_id: string;
  amount_paise: number;
  currency: string;
  status: 'pending';
  method: 'razorpay';
  provider: 'razorpay';
  provider_link_id: string;
  short_url: string;
  reference_id: string;
  expires_at: string | null;
};

// Insert outcomes: success (returns the new id) OR the partial unique index
// on (gym_id, reference_id) firing because a parallel run won the race. The
// orchestrator handles `unique_violation` by re-fetching the racing row.
// Other DB errors should be thrown by the dep -- the orchestrator does not
// try to recover from them.
export type InsertOutcome =
  | { ok: true; id: string }
  | { ok: false; reason: 'unique_violation' };

export type SendPaymentLinkDeps = {
  paymentsEnv: PaymentsEnv;
  messagingEnv: MessagingEnv;

  // Tenant-scoped lookups. The edge function uses the service-role client
  // (RLS bypassed) but still filters by gym_id explicitly so a leaked id
  // from one gym can't read another gym's row.
  fetchMember: (gymId: string, memberId: string) => Promise<MemberRow | null>;
  fetchPlan: (gymId: string, planId: string) => Promise<PlanRow | null>;
  fetchGym: (gymId: string) => Promise<GymRow | null>;

  findExistingPayment: (
    gymId: string,
    referenceId: string,
  ) => Promise<ExistingPaymentRow | null>;
  insertPayment: (input: PaymentInsert) => Promise<InsertOutcome>;

  // Vendor-neutral adapters from 7.1 + 6.1, injected so unit tests drive
  // every outcome. Edge function passes the real `generatePaymentLink` and
  // `sendMessage` bound to env.
  generatePaymentLink: (
    env: PaymentsEnv,
    recipient: PaymentRecipient,
    request: PaymentLinkRequest,
  ) => Promise<PaymentsResult<PaymentLink>>;
  sendMessage: (
    env: MessagingEnv,
    to: Recipient,
    template: MessageTemplate,
  ) => Promise<MessagingResult<SentMessage>>;

  // "Now" in the gym's local timezone. Edge function passes `() => new Date()`;
  // tests pass a fixed Date so reference_id and expires_at are deterministic.
  now?: () => Date;

  // Override the default 24h TTL (mostly for tests).
  expireByHours?: number;
};

export type SendPaymentLinkOk = {
  ok: true;
  shortUrl: string;
  paymentId: string;
  // true if this call reused an existing pending+unexpired row (no Razorpay
  // call, no WhatsApp send) OR if a parallel race lost the insert.
  reused: boolean;
  whatsappSent: boolean;
  whatsappError: { code: MessagingError['code']; message: string } | null;
};

export type SendPaymentLinkErrCode =
  | 'invalid_input'
  | 'member_not_found'
  | 'plan_not_found'
  | 'gym_not_found'
  | 'plan_member_gym_mismatch'
  | 'payment_link_failed'
  | 'race_recovery_failed';

export type SendPaymentLinkErr = {
  ok: false;
  code: SendPaymentLinkErrCode;
  message: string;
  details?: { code: PaymentsError['code']; message: string };
};

export type SendPaymentLinkResult = SendPaymentLinkOk | SendPaymentLinkErr;

export async function sendPaymentLink(
  deps: SendPaymentLinkDeps,
  input: SendPaymentLinkInput,
): Promise<SendPaymentLinkResult> {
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
  // Belt-and-braces co-tenancy check. RLS + the DB trigger on payments already
  // reject cross-gym ids; the explicit check here gives a clean error code
  // before any Razorpay call instead of bubbling a DB-level raise.
  if (member.gym_id !== input.gymId || plan.gym_id !== input.gymId) {
    return {
      ok: false,
      code: 'plan_member_gym_mismatch',
      message: 'Member or plan does not belong to the requested gym.',
    };
  }

  const now = deps.now?.() ?? new Date();
  const referenceId = buildPaymentReferenceId(
    input.gymId,
    input.memberId,
    input.planId,
    now,
  );

  // Reuse-path: an existing pending+unexpired row in the same calendar month.
  const existing = await deps.findExistingPayment(input.gymId, referenceId);
  if (existing && existing.status === 'pending' && existing.short_url && !isExpired(existing.expires_at, now)) {
    return {
      ok: true,
      shortUrl: existing.short_url,
      paymentId: existing.id,
      reused: true,
      whatsappSent: false,
      whatsappError: null,
    };
  }

  const ttlHours = deps.expireByHours ?? DEFAULT_PAYMENT_LINK_TTL_HOURS;
  const expireBy = Math.floor(now.getTime() / 1000) + ttlHours * 3600;
  const amountPaise = Math.round(plan.price * 100);
  const recipient: PaymentRecipient = {
    name: member.name,
    phone: member.phone,
    ...(member.email ? { email: member.email } : {}),
  };
  const linkRequest: PaymentLinkRequest = {
    amount: amountPaise,
    currency: gym.currency,
    referenceId,
    description: `${plan.name} renewal — ${member.name}`,
    expireBy,
    notes: {
      gym_id: input.gymId,
      member_id: input.memberId,
      plan_id: input.planId,
    },
  };

  const linkResult = await deps.generatePaymentLink(deps.paymentsEnv, recipient, linkRequest);
  if (!linkResult.ok) {
    return {
      ok: false,
      code: 'payment_link_failed',
      message: linkResult.error.message,
      details: { code: linkResult.error.code, message: linkResult.error.message },
    };
  }

  const expiresAtIso = new Date(expireBy * 1000).toISOString();
  const insertOutcome = await deps.insertPayment({
    gym_id: input.gymId,
    member_id: input.memberId,
    plan_id: input.planId,
    amount_paise: amountPaise,
    currency: gym.currency,
    status: 'pending',
    method: 'razorpay',
    provider: 'razorpay',
    provider_link_id: linkResult.data.providerLinkId,
    short_url: linkResult.data.shortUrl,
    reference_id: referenceId,
    expires_at: expiresAtIso,
  });

  let paymentId: string;
  let raceReused = false;
  if (insertOutcome.ok) {
    paymentId = insertOutcome.id;
  } else {
    // Parallel click won the race. Re-fetch the row that landed first and
    // return its short_url. Skip the WhatsApp send -- the racing run will
    // (or already did) send its own template.
    const winner = await deps.findExistingPayment(input.gymId, referenceId);
    if (!winner || !winner.short_url) {
      return {
        ok: false,
        code: 'race_recovery_failed',
        message: 'unique_violation but the racing row could not be re-read.',
      };
    }
    return {
      ok: true,
      shortUrl: winner.short_url,
      paymentId: winner.id,
      reused: true,
      whatsappSent: false,
      whatsappError: null,
    };
  }

  // WhatsApp send is the FINAL step. If it fails, the payment row remains so
  // the webhook can still confirm payment; surface the error to the operator
  // but don't roll back the DB write.
  const amountText = formatAmountForTemplate(amountPaise, gym.currency);
  const template: MessageTemplate = {
    name: PAYMENT_LINK_TEMPLATE_NAME,
    parameters: [member.name, amountText, linkResult.data.shortUrl],
  };
  const messageResult = await deps.sendMessage(
    deps.messagingEnv,
    { phone: member.phone, name: member.name },
    template,
  );

  return {
    ok: true,
    shortUrl: linkResult.data.shortUrl,
    paymentId,
    reused: raceReused,
    whatsappSent: messageResult.ok,
    whatsappError: messageResult.ok
      ? null
      : { code: messageResult.error.code, message: messageResult.error.message },
  };
}

// `gymId:memberId:planId:YYYY-MM` in IST. Calendar month derived in
// Asia/Kolkata so a re-click at 23:59 IST on the 31st stays in the same
// reference window as a click at 00:01 IST on the 1st of the following day
// -- the call is correctly treated as a different month.
export function buildPaymentReferenceId(
  gymId: string,
  memberId: string,
  planId: string,
  now: Date,
): string {
  return `${gymId}:${memberId}:${planId}:${istYearMonth(now)}`;
}

function istYearMonth(date: Date): string {
  // en-CA produces YYYY-MM-DD. Slice the first 7 chars for YYYY-MM.
  // CLAUDE.md §8: v1 defaults to Asia/Kolkata.
  const ymd = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(date);
  return ymd.slice(0, 7);
}

function isExpired(expiresAtIso: string | null, now: Date): boolean {
  if (!expiresAtIso) return false;
  const t = Date.parse(expiresAtIso);
  if (!Number.isFinite(t)) return false;
  return t <= now.getTime();
}

// AiSensy templates are pre-approved text; we hand the recipient a plain
// "₹1,500" string. Inlined to keep this file Deno-portable -- the edge
// function bundle won't pull in src/utils (mirrors the template.ts pattern
// in src/lib/reminders).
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
