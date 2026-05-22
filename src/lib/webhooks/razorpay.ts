// Pure orchestrator for the Razorpay webhook (Step 8.1).
//
// Razorpay POSTs a JSON event whenever a payment_link.* transition happens.
// The Edge Function (supabase/functions/razorpay-webhook) verifies the
// HMAC-SHA256 signature against `RAZORPAY_WEBHOOK_SECRET`, parses the body,
// and hands the parsed event to this orchestrator. The orchestrator decides
// what to do and dispatches a single atomic write through the injected
// `applyPaymentPaid` dep.
//
// Why a separate file from the Edge Function:
//   1. Unit testability. Every dep is injected; vitest covers every branch
//      without Supabase, without real HTTP, without crypto.
//   2. Vendor neutrality. The dep contract is provider-neutral -- the only
//      Razorpay-specific code is the input shape (`RazorpayWebhookEvent`).
//      A future "stripe-webhook" function can reuse `applyPaymentPaid`
//      verbatim with its own event-shape adapter.
//   3. Deno portability. This file uses only WHATWG / ECMA-262 -- no Node,
//      no Supabase client. The Edge entrypoint imports it via the
//      `.ts`-extension convention (pattern #37).
//
// Atomicity model:
//   The orchestrator computes the new expiry date in JS so the math is
//   unit-testable and the new value is surfaced in the response body.
//   The injected `applyPaymentPaid` dep is the boundary where the actual DB
//   write happens; in production it wraps the SQL function `apply_payment_paid`
//   from migration 0010, which flips the payments row and bumps
//   members.current_expiry_date in a single round-trip (one transaction).
//
// Idempotency:
//   Razorpay retries on 5xx until it gets a 2xx. We MUST be a 200 no-op when
//   we see a duplicate `payment_link.paid` -- otherwise the member's expiry
//   gets extended twice. The probe is `payment.status === 'paid'` at lookup
//   time. The SQL function additionally guards with `where status <> 'paid'`
//   so even a concurrent re-fire that wins the race after our probe but
//   before our update is a no-op at the DB level.
//
// Non-paid events:
//   `payment_link.expired`, `payment_link.cancelled`, `payment_link.partially_paid`
//   etc. are acknowledged with a `code: 'ignored_event'` success result. The
//   Edge Function maps that to a 200 so Razorpay stops retrying. We don't
//   alter the payments.status for these today; the operator surfaces them
//   via the UI in a later step.

export type RazorpayWebhookEvent = {
  event?: unknown;
  payload?: {
    payment_link?: { entity?: { id?: unknown; status?: unknown; reference_id?: unknown } };
    payment?: { entity?: { id?: unknown; amount?: unknown } };
  } | unknown;
  created_at?: unknown;
};

// Projection of `payments` joined with `members.current_expiry_date` and
// `plans.duration_days`. The Edge Function builds this from one
// `findPaymentByLinkId` query (single round-trip via a relationship select).
export type PaymentLookup = {
  id: string;
  status: string;
  member_id: string;
  plan_id: string | null;
  plan_duration_days: number | null;
  member_current_expiry_date: string | null; // YYYY-MM-DD or null
};

export type ApplyPaymentPaidInput = {
  paymentId: string;
  providerPaymentId: string;
  paidOn: string;        // YYYY-MM-DD (IST)
  newExpiryDate: string; // YYYY-MM-DD
};

export type ProcessRazorpayWebhookDeps = {
  // Caller looks up the payment row by Razorpay link id. Returns null when
  // we've never seen that link id (e.g., the event references a link we
  // never recorded, or it was deleted out from under us).
  findPaymentByLinkId: (providerLinkId: string) => Promise<PaymentLookup | null>;

  // Atomic write: flip payments.status to 'paid' + set provider_payment_id
  // + paid_on, then set members.current_expiry_date. Edge Function wires this
  // to the `apply_payment_paid` SQL function from migration 0010. Tests pass
  // a vi.fn().
  applyPaymentPaid: (input: ApplyPaymentPaidInput) => Promise<void>;

  // "Now" in the gym's local clock. Edge Function passes `() => new Date()`;
  // tests pass a fixed Date so paid_on + newExpiryDate are deterministic.
  now?: () => Date;
};

export const PAYMENT_LINK_PAID_EVENT = 'payment_link.paid';

export type ProcessRazorpayWebhookOk =
  | {
      ok: true;
      code: 'applied';
      paymentId: string;
      providerPaymentId: string;
      newExpiryDate: string;
      paidOn: string;
    }
  | { ok: true; code: 'idempotent'; paymentId: string }
  | { ok: true; code: 'ignored_event'; event: string };

export type ProcessRazorpayWebhookErrCode =
  | 'invalid_payload'
  | 'payment_not_found'
  | 'plan_missing';

export type ProcessRazorpayWebhookErr = {
  ok: false;
  code: ProcessRazorpayWebhookErrCode;
  message: string;
};

export type ProcessRazorpayWebhookResult =
  | ProcessRazorpayWebhookOk
  | ProcessRazorpayWebhookErr;

export async function processRazorpayWebhook(
  deps: ProcessRazorpayWebhookDeps,
  rawEvent: unknown,
): Promise<ProcessRazorpayWebhookResult> {
  if (!isObject(rawEvent)) {
    return {
      ok: false,
      code: 'invalid_payload',
      message: 'event body must be an object',
    };
  }
  const event = rawEvent as RazorpayWebhookEvent;
  const eventName = typeof event.event === 'string' ? event.event : '';

  if (eventName !== PAYMENT_LINK_PAID_EVENT) {
    return { ok: true, code: 'ignored_event', event: eventName };
  }

  const payload = isObject(event.payload) ? event.payload : null;
  const linkEntity = isObject(payload?.payment_link)
    ? (payload!.payment_link as { entity?: unknown }).entity
    : null;
  const payEntity = isObject(payload?.payment)
    ? (payload!.payment as { entity?: unknown }).entity
    : null;

  const linkId =
    isObject(linkEntity) && typeof (linkEntity as { id?: unknown }).id === 'string'
      ? ((linkEntity as { id: string }).id)
      : '';
  const providerPaymentId =
    isObject(payEntity) && typeof (payEntity as { id?: unknown }).id === 'string'
      ? ((payEntity as { id: string }).id)
      : '';

  if (!linkId || !providerPaymentId) {
    return {
      ok: false,
      code: 'invalid_payload',
      message: 'payload.payment_link.entity.id and payload.payment.entity.id are required',
    };
  }

  const payment = await deps.findPaymentByLinkId(linkId);
  if (!payment) {
    return {
      ok: false,
      code: 'payment_not_found',
      message: `no payment row for provider_link_id=${linkId}`,
    };
  }

  if (payment.status === 'paid') {
    return { ok: true, code: 'idempotent', paymentId: payment.id };
  }

  // ON DELETE SET NULL on payments.plan_id (migration 0009) means a plan
  // deletion races us. Without duration_days we can't extend the member;
  // surface a hard error so the operator (or an alert) catches it. The
  // payment row stays 'pending' until the operator resolves manually.
  if (!payment.plan_id || payment.plan_duration_days == null) {
    return {
      ok: false,
      code: 'plan_missing',
      message: `payment ${payment.id} has no plan or duration; cannot compute new expiry`,
    };
  }

  const now = deps.now?.() ?? new Date();
  const todayYMD = istTodayYMD(now);
  const base = pickLaterYMD(payment.member_current_expiry_date, todayYMD);
  const newExpiryDate = addDaysYMD(base, payment.plan_duration_days);

  await deps.applyPaymentPaid({
    paymentId: payment.id,
    providerPaymentId,
    paidOn: todayYMD,
    newExpiryDate,
  });

  return {
    ok: true,
    code: 'applied',
    paymentId: payment.id,
    providerPaymentId,
    newExpiryDate,
    paidOn: todayYMD,
  };
}

// Exported for unit tests that pin the date math without invoking the full
// orchestrator (lets the test name the function it's exercising).
export function istTodayYMD(date: Date): string {
  // en-CA produces YYYY-MM-DD; Asia/Kolkata mirrors send-reminders
  // (HANDOVER pattern #69).
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(date);
}

export function pickLaterYMD(a: string | null | undefined, b: string): string {
  if (!a) return b;
  // YYYY-MM-DD strings sort lexicographically the same way they sort as dates.
  return a > b ? a : b;
}

export function addDaysYMD(ymd: string, days: number): string {
  const [yStr, mStr, dStr] = ymd.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  // UTC math: avoids DST shenanigans (IST has no DST today, but the same
  // calendar arithmetic should work for any timezone the gym is in).
  const t = Date.UTC(y, m - 1, d + days);
  const out = new Date(t);
  const yy = out.getUTCFullYear();
  const mm = String(out.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(out.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
