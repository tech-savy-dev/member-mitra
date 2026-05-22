// Razorpay Payment Links API adapter.
//
// Why Razorpay for V1: India-first, UPI support, INR-denominated, and the
// Payment Links product is a single POST that returns a `short_url` we can
// drop straight into a WhatsApp message. Switching to Stripe (or anyone else)
// later means writing a sibling driver and routing through `index.ts` -- all
// callers (Step 7.3 send-payment-link flow, Step 7.4 MembersPage button)
// keep talking to `generatePaymentLink`.
//
// This module is intentionally env-free: callers (Step 8 edge function,
// vitest, future browser-side dev tool) pass an explicit config object and
// an optional fetchImpl. Same module runs unchanged in Vite, Vitest, and the
// Deno runtime used by Supabase Edge Functions.
//
// Idempotency, retry, and DB writes are the caller's job. This adapter makes
// exactly one HTTP call and surfaces a typed result per outcome.

const RAZORPAY_DEFAULT_URL = 'https://api.razorpay.com/v1';

const E164_RE = /^\+[1-9]\d{6,14}$/;
const ISO_CURRENCY_RE = /^[A-Z]{3}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type RazorpayConfig = {
  keyId: string;
  keySecret: string;
  baseUrl?: string;
};

export type RazorpayCustomer = {
  name: string;
  contact: string;
  email?: string;
};

export type RazorpayPaymentLinkInput = {
  amountPaise: number;
  currency: string;
  customer: RazorpayCustomer;
  referenceId?: string;
  description?: string;
  expireBy?: number;
  callbackUrl?: string;
  notes?: Record<string, string>;
};

export type PaymentsErrorCode =
  | 'invalid_config'
  | 'invalid_input'
  | 'rate_limited'
  | 'auth_failed'
  | 'provider_error'
  | 'network'
  | 'unknown';

export type PaymentsError = { code: PaymentsErrorCode; message: string };

export type PaymentsResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: PaymentsError };

export type PaymentLink = {
  providerLinkId: string;
  shortUrl: string;
  status: string;
  amountPaise: number;
  currency: string;
  expiresAt?: number;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function err(code: PaymentsErrorCode, message: string): PaymentsError {
  return { code, message };
}

function basicAuth(keyId: string, keySecret: string): string {
  // btoa is available in Vite, Vitest (jsdom), Node 22+, and Deno -- the four
  // runtimes this module is expected to run in. Razorpay credentials are ASCII,
  // so no encoding edge cases.
  return `Basic ${btoa(`${keyId}:${keySecret}`)}`;
}

export async function createRazorpayPaymentLink(
  config: RazorpayConfig,
  input: RazorpayPaymentLinkInput,
  fetchImpl: FetchLike = fetch,
): Promise<PaymentsResult<PaymentLink>> {
  if (!config.keyId?.trim()) {
    return { ok: false, error: err('invalid_config', 'Razorpay key id is required.') };
  }
  if (!config.keySecret?.trim()) {
    return { ok: false, error: err('invalid_config', 'Razorpay key secret is required.') };
  }
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    return {
      ok: false,
      error: err('invalid_input', 'Payment amount must be a positive integer in paise.'),
    };
  }
  if (!input.currency || !ISO_CURRENCY_RE.test(input.currency)) {
    return {
      ok: false,
      error: err('invalid_input', 'Currency must be a 3-letter ISO code (e.g. INR).'),
    };
  }
  if (!input.customer?.name?.trim()) {
    return { ok: false, error: err('invalid_input', 'Customer name is required.') };
  }
  if (!input.customer.contact || !E164_RE.test(input.customer.contact)) {
    return {
      ok: false,
      error: err('invalid_input', 'Customer contact must be in E.164 format.'),
    };
  }
  if (input.customer.email && !EMAIL_RE.test(input.customer.email)) {
    return { ok: false, error: err('invalid_input', 'Customer email is invalid.') };
  }
  if (input.expireBy !== undefined) {
    if (!Number.isInteger(input.expireBy) || input.expireBy <= 0) {
      return {
        ok: false,
        error: err('invalid_input', 'expireBy must be a positive Unix timestamp (seconds).'),
      };
    }
  }

  const baseUrl = config.baseUrl ?? RAZORPAY_DEFAULT_URL;
  const url = `${baseUrl}/payment_links`;
  const payload: Record<string, unknown> = {
    amount: input.amountPaise,
    currency: input.currency,
    customer: {
      name: input.customer.name,
      contact: input.customer.contact,
      ...(input.customer.email ? { email: input.customer.email } : {}),
    },
    notify: { sms: false, email: false },
    reminder_enable: false,
  };
  if (input.referenceId) payload.reference_id = input.referenceId;
  if (input.description) payload.description = input.description;
  if (input.expireBy) payload.expire_by = input.expireBy;
  if (input.callbackUrl) {
    payload.callback_url = input.callbackUrl;
    payload.callback_method = 'get';
  }
  if (input.notes) payload.notes = input.notes;

  let resp: Response;
  try {
    resp = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: basicAuth(config.keyId, config.keySecret),
      },
      body: JSON.stringify(payload),
    });
  } catch (caught) {
    const message = caught instanceof Error ? caught.message.toLowerCase() : '';
    if (
      message.includes('failed to fetch') ||
      message.includes('network') ||
      message.includes('fetch')
    ) {
      return { ok: false, error: err('network', 'Could not reach Razorpay.') };
    }
    return { ok: false, error: err('unknown', 'Unexpected error creating payment link.') };
  }

  if (resp.status === 401 || resp.status === 403) {
    return { ok: false, error: err('auth_failed', 'Razorpay rejected the API credentials.') };
  }
  if (resp.status === 429) {
    return { ok: false, error: err('rate_limited', 'Razorpay rate-limited the request.') };
  }
  if (resp.status >= 500) {
    return {
      ok: false,
      error: err('provider_error', `Razorpay error (HTTP ${resp.status}).`),
    };
  }
  if (!resp.ok) {
    const reason = await readErrorDescription(resp);
    return {
      ok: false,
      error: err('provider_error', reason ?? `Razorpay returned HTTP ${resp.status}.`),
    };
  }

  let body: unknown = null;
  try {
    body = await resp.json();
  } catch {
    return {
      ok: false,
      error: err('provider_error', 'Razorpay response was not valid JSON.'),
    };
  }

  const parsed = parsePaymentLinkBody(body);
  if (!parsed) {
    return {
      ok: false,
      error: err('provider_error', 'Razorpay response was missing id or short_url.'),
    };
  }
  return { ok: true, data: parsed };
}

async function readErrorDescription(resp: Response): Promise<string | null> {
  try {
    const body = (await resp.json()) as unknown;
    if (body && typeof body === 'object') {
      const o = body as Record<string, unknown>;
      const error = o.error;
      if (error && typeof error === 'object') {
        const desc = (error as Record<string, unknown>).description;
        if (typeof desc === 'string' && desc.trim()) return desc;
      }
    }
  } catch {
    // fall through to null
  }
  return null;
}

function parsePaymentLinkBody(body: unknown): PaymentLink | null {
  if (!body || typeof body !== 'object') return null;
  const o = body as Record<string, unknown>;
  const id = typeof o.id === 'string' ? o.id : null;
  const shortUrl = typeof o.short_url === 'string' ? o.short_url : null;
  if (!id || !shortUrl) return null;
  const status = typeof o.status === 'string' ? o.status : 'created';
  const amountPaise = typeof o.amount === 'number' ? o.amount : 0;
  const currency = typeof o.currency === 'string' ? o.currency : '';
  const expiresAt = typeof o.expire_by === 'number' ? o.expire_by : undefined;
  return {
    providerLinkId: id,
    shortUrl,
    status,
    amountPaise,
    currency,
    expiresAt,
  };
}
