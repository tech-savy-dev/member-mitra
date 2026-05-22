// Generic payments entry point. Per CLAUDE.md §8 adapter rules, the UI / cron
// MUST call `generatePaymentLink()` from this module, NOT a vendor-specific
// function. Swapping Razorpay for Stripe (or anyone else) later means writing
// another driver (e.g. `stripe.ts`) and extending the switch -- callers stay
// untouched.
//
// Env is passed in explicitly, not read here, so the same module works in
// Vite (browser tests) and Deno (edge functions). The Step 7.3 send-link flow
// will hand in `Deno.env`-derived values; tests pass any object.

import {
  createRazorpayPaymentLink,
  type PaymentLink,
  type PaymentsResult,
  type RazorpayConfig,
  type RazorpayPaymentLinkInput,
} from './razorpay.ts';

export type {
  PaymentLink,
  PaymentsError,
  PaymentsErrorCode,
  PaymentsResult,
} from './razorpay.ts';

export type PaymentsDriver = 'razorpay' | 'stub';

export type PaymentsEnv = {
  driver?: string;
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  razorpayBaseUrl?: string;
};

export type PaymentRecipient = {
  name: string;
  phone: string;
  email?: string;
};

export type PaymentLinkRequest = {
  amount: number;
  currency: string;
  referenceId?: string;
  description?: string;
  expireBy?: number;
  callbackUrl?: string;
  notes?: Record<string, string>;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function resolveDriver(env: PaymentsEnv): PaymentsDriver {
  return env.driver === 'stub' ? 'stub' : 'razorpay';
}

export async function generatePaymentLink(
  env: PaymentsEnv,
  recipient: PaymentRecipient,
  request: PaymentLinkRequest,
  fetchImpl?: FetchLike,
): Promise<PaymentsResult<PaymentLink>> {
  const driver = resolveDriver(env);

  if (driver === 'stub') {
    return {
      ok: true,
      data: {
        providerLinkId: `stub-${request.referenceId ?? recipient.phone}`,
        shortUrl: `https://stub.local/pl/${request.referenceId ?? recipient.phone}`,
        status: 'created',
        amountPaise: request.amount,
        currency: request.currency,
        expiresAt: request.expireBy,
      },
    };
  }

  const config: RazorpayConfig = {
    keyId: env.razorpayKeyId ?? '',
    keySecret: env.razorpayKeySecret ?? '',
    baseUrl: env.razorpayBaseUrl,
  };
  const input: RazorpayPaymentLinkInput = {
    amountPaise: request.amount,
    currency: request.currency,
    customer: {
      name: recipient.name,
      contact: recipient.phone,
      ...(recipient.email ? { email: recipient.email } : {}),
    },
    ...(request.referenceId ? { referenceId: request.referenceId } : {}),
    ...(request.description ? { description: request.description } : {}),
    ...(request.expireBy ? { expireBy: request.expireBy } : {}),
    ...(request.callbackUrl ? { callbackUrl: request.callbackUrl } : {}),
    ...(request.notes ? { notes: request.notes } : {}),
  };
  return createRazorpayPaymentLink(config, input, fetchImpl);
}
